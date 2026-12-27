import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  AgentdHostedKnowledgeErrorReason,
  AgentdHostedKnowledgePreview,
  AgentdHostedKnowledgeStatus,
} from "@t3tools/contracts/agentdHostedKnowledge";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { libraosConsoleUrl } from "./libraosConsole";
import type * as Cause from "effect/Cause";
import { T, Var, useGT, plural, part } from "gt-react";
import { useId, useState, type ReactNode } from "react";

import {
  agentdEnvironment,
  useHostedKnowledge,
  useHostedKnowledgeCommands,
} from "../../lib/agentdState";
import { formatBytes } from "../../lib/formatBytes";
import { useLibraosGateway } from "../../lib/libraosGatewayState";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

type Settled<A> =
  | { readonly _tag: "Success"; readonly value: A }
  | { readonly _tag: "Failure"; readonly cause: Cause.Cause<unknown> };

interface Failure {
  readonly reason: AgentdHostedKnowledgeErrorReason | null;
  readonly message: string;
  readonly scope?: string;
}

function readFailure(result: { readonly cause: Cause.Cause<unknown> }): Failure {
  const error = squashAtomCommandFailure(result);
  if (
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    error._tag === "AgentdHostedKnowledgeError" &&
    "reason" in error &&
    "message" in error
  ) {
    const scope = "scope" in error && typeof error.scope === "string" ? error.scope : undefined;
    return {
      reason: error.reason as AgentdHostedKnowledgeErrorReason,
      message: String(error.message),
      ...(scope === undefined ? {} : { scope }),
    };
  }
  return { reason: null, message: error instanceof Error ? error.message : String(error) };
}

/** Why the switch is not offered, or why a step failed, with what the person can do. */
function Reason({
  reason,
  scope,
  message,
}: {
  readonly reason: AgentdHostedKnowledgeStatus["reason"] | AgentdHostedKnowledgeErrorReason | null;
  readonly scope?: string | undefined;
  readonly message?: string | undefined;
}) {
  const gt = useGT();
  switch (reason) {
    case "notSetUp":
      return <>{gt`Set up LibraOS Engine on this computer to use it.`}</>;
    case "eulaNotAccepted":
      return (
        <T>
          LibraOS Engine&apos;s End User Agreement is not accepted on this computer. Read and accept
          it by running <code>libraos-engine init</code> in a terminal.
        </T>
      );
    case "engineTooOld":
      return (
        <T>
          This LibraOS Engine cannot turn it on. Update it with <code>libraos-engine upgrade</code>.
        </T>
      );
    case "runtimeConfigured":
      return (
        <>
          {gt`A local Runtime is configured, so LibraOS Engine searches it and uploads nothing to LibraOS.`}
        </>
      );
    case "missingScope":
      return (
        <T>
          Your LibraOS key does not have the <Var>{scope ?? "knowledge"}</Var> scope. Add it on{" "}
          <a
            href={libraosConsoleUrl("/api-keys")}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-4"
          >
            Console&apos;s API keys page
          </a>
          .
        </T>
      );
    case "noKey":
      return (
        <T>
          LibraOS Engine has no LibraOS key for the cloud on this computer. Set up Cloud Workers
          first; the knowledge base uses the same key.
        </T>
      );
    case "keyRefused":
      return (
        <T>
          Your workspace refused LibraOS Engine&apos;s key. Check it on{" "}
          <a
            href={libraosConsoleUrl("/api-keys")}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-4"
          >
            Console&apos;s API keys page
          </a>
          .
        </T>
      );
    default:
      return <>{message ?? gt`LibraOS Engine could not do this.`}</>;
  }
}

/** Turning on: Engine's dry run first, the workspace address only when Engine has none. */
function TurnOnDialog({
  environmentId,
  onClose,
  onConnected,
}: {
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
  readonly onConnected: (note: string | null) => void;
}) {
  const gt = useGT();
  const addressId = useId();
  const commands = useHostedKnowledgeCommands();
  const [phase, setPhase] = useState<"start" | "reading" | "address" | "preview" | "uploading">(
    "start",
  );
  const [address, setAddress] = useState("");
  const [preview, setPreview] = useState<AgentdHostedKnowledgePreview | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const busy = phase === "reading" || phase === "uploading";

  async function read(url: string | null) {
    setPhase("reading");
    setFailure(null);
    const result: Settled<AgentdHostedKnowledgePreview> = await commands.preview({
      environmentId,
      input: url === null ? {} : { url },
    });
    if (result._tag === "Success") {
      setPreview(result.value);
      setPhase("preview");
      return;
    }
    const failed = readFailure(result);
    const asksAddress = failed.reason === "needsAddress" || failed.reason === "invalidAddress";
    setFailure(failed.reason === "needsAddress" ? null : failed);
    setPhase(asksAddress || url !== null ? "address" : "start");
  }

  async function upload(confirmed: AgentdHostedKnowledgePreview) {
    setPhase("uploading");
    setFailure(null);
    const result: Settled<{ uploaded: number; failed: number; note?: string }> =
      await commands.connect({ environmentId, input: { url: confirmed.url } });
    if (result._tag === "Failure") {
      setFailure(readFailure(result));
      setPhase("preview");
      return;
    }
    onConnected(result.value.failed > 0 ? (result.value.note ?? null) : null);
    onClose();
  }

  const counts =
    preview === null
      ? []
      : [
          [gt`Pull requests`, preview.counts.pullRequests],
          [gt`Issues`, preview.counts.issues],
          [gt`Test runs`, preview.counts.testRuns],
          [gt`Handoffs: goal, state, decisions, open items and paths`, preview.counts.handoffs],
          [gt`Session summaries, with their working folder`, preview.counts.sessions],
        ];

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogPopup showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>
            <T>Turn on the hosted knowledge base</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              LibraOS Engine uploads its ledger to your LibraOS workspace and keeps it in sync, so
              search and ask work from every machine. Nothing is uploaded until you confirm.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-3 text-sm">
            {phase === "start" || phase === "reading" ? (
              <p className="text-muted-foreground">
                {phase === "reading" ? (
                  <T>Counting what would be uploaded…</T>
                ) : (
                  <T>First, LibraOS Engine counts what it would upload. Nothing is sent.</T>
                )}
              </p>
            ) : null}
            {phase === "address" ? (
              <div className="grid gap-1">
                <Label htmlFor={addressId}>
                  <T>Workspace address</T>
                </Label>
                <Input
                  id={addressId}
                  placeholder="https://"
                  value={address}
                  onChange={(event) => setAddress(event.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  <T>
                    LibraOS Engine has no workspace address yet. Your workspace&apos;s https address
                    is on{" "}
                    <a
                      href={libraosConsoleUrl("/api-keys")}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline underline-offset-4"
                    >
                      Console&apos;s API keys page
                    </a>
                    .
                  </T>
                </p>
              </div>
            ) : null}
            {preview !== null && (phase === "preview" || phase === "uploading") ? (
              <>
                <p>
                  <T>
                    These records from the whole ledger on this computer, every repository and
                    everyone who shares it, go to <Var>{preview.url}</Var>:
                  </T>
                </p>
                <ul className="grid gap-0.5 rounded-md border border-border px-3 py-2">
                  {counts.map(([label, count]) => (
                    <li key={label} className="flex justify-between gap-4">
                      <span>{label}</span>
                      <span className="tabular-nums">{count}</span>
                    </li>
                  ))}
                </ul>
                <p>
                  {gt`${plural({ documents: preview.documents }, { one: part`${{ documents: preview.documents }} document`, other: part`${{ documents: preview.documents }} documents` })}, about ${{ size: formatBytes(preview.bytes) }}.`}
                </p>
                <p className="text-xs text-muted-foreground">
                  <T>
                    Handoffs and session summaries can include code, paths, decisions and excerpts
                    of prompts and replies. Separate message, prompt and decision records, full
                    transcripts and key files stay on this computer. LibraOS Engine sends its key
                    from{" "}
                    <code>
                      <Var>{preview.keyFile}</Var>
                    </code>
                    ; this app never reads it.
                  </T>
                </p>
              </>
            ) : null}
            {failure !== null ? (
              <p role="alert" className="text-xs text-destructive-foreground">
                <Reason reason={failure.reason} scope={failure.scope} message={failure.message} />
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          {phase === "start" || phase === "reading" ? (
            <Button disabled={busy} onClick={() => void read(null)}>
              <T>Show what will be uploaded</T>
            </Button>
          ) : phase === "address" ? (
            <Button disabled={address.trim() === ""} onClick={() => void read(address.trim())}>
              <T>Show what will be uploaded</T>
            </Button>
          ) : preview !== null ? (
            <Button disabled={busy} onClick={() => void upload(preview)}>
              {phase === "uploading" ? <T>Uploading…</T> : <T>Upload and turn on</T>}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function TurnOffDialog({
  environmentId,
  url,
  onClose,
  onDone,
}: {
  readonly environmentId: EnvironmentId;
  readonly url: string | undefined;
  readonly onClose: () => void;
  readonly onDone: (deleted: boolean) => void;
}) {
  const commands = useHostedKnowledgeCommands();
  const [deleteCopy, setDeleteCopy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  async function turnOff() {
    setBusy(true);
    setFailure(null);
    const result: Settled<{ deleted: boolean }> = await commands.disconnect({
      environmentId,
      input: { deleteCopy },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setFailure(readFailure(result));
      return;
    }
    onDone(result.value.deleted);
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogPopup showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>
            <T>Turn off the hosted knowledge base</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              LibraOS Engine stops uploading, and search and ask use this computer&apos;s ledger
              again.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-3 text-sm">
            <p>
              {url === undefined ? (
                <T>
                  The copy already uploaded stays in your LibraOS workspace unless you delete it
                  here. To delete it later, run{" "}
                  <code>libraos-engine cloud disconnect --delete</code> in a terminal.
                </T>
              ) : (
                <T>
                  The copy already uploaded stays at <Var>{url}</Var> unless you delete it here. To
                  delete it later, run <code>libraos-engine cloud disconnect --delete</code> in a
                  terminal.
                </T>
              )}
            </p>
            <label className="flex cursor-pointer items-center gap-2">
              <Checkbox
                checked={deleteCopy}
                disabled={busy}
                onCheckedChange={(checked) => setDeleteCopy(checked === true)}
              />
              <span>
                <T>Also delete the uploaded copy from my workspace</T>
              </span>
            </label>
            {failure !== null ? (
              <p role="alert" className="text-xs text-destructive-foreground">
                <Reason reason={failure.reason} scope={failure.scope} message={failure.message} />
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button
            variant={deleteCopy ? "destructive" : "default"}
            disabled={busy}
            onClick={() => void turnOff()}
          >
            {deleteCopy ? <T>Turn off and delete</T> : <T>Turn off</T>}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/**
 * The hosted knowledge base, wherever LibraOS is connected: off, on with its documents and size, or
 * why not. Shown while it is on even when LibraOS is signed out, so it can be turned off.
 */
export function HostedKnowledgeRow({
  environmentId: target,
  className,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly className?: string;
}) {
  const gt = useGT();
  const headingId = useId();
  const gateway = useLibraosGateway(target);
  const knowledge = useHostedKnowledge(target);
  const environmentId = knowledge.environmentId;
  const canChange = useAtomValue(
    agentdEnvironment.hostedKnowledgeConnect.permissionAtom(environmentId),
  );
  const [dialog, setDialog] = useState<"on" | "off" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const status = knowledge.data;
  const signedIn = gateway.data?.connected === true;
  if (environmentId === null || (!signedIn && status?.connected !== true)) return null;

  let line: ReactNode;
  let warn = false;
  let action: ReactNode = null;
  if (status === null) {
    if (knowledge.error === null) {
      line = gt`Checking…`;
    } else {
      line = knowledge.error;
      warn = true;
      action = (
        <Button size="sm" variant="outline" onClick={knowledge.refresh}>
          <T>Retry</T>
        </Button>
      );
    }
  } else if (status.state === "off") {
    line = gt`Off. Search and ask use only this computer's ledger.`;
    action = canChange ? (
      <Button size="sm" variant="outline" onClick={() => setDialog("on")}>
        {gt({ context: "verb, turns on the hosted knowledge base" })`Turn on`}
      </Button>
    ) : null;
  } else if (status.state === "on") {
    line = (
      <>
        {gt`On: ${plural({ documents: status.documents ?? 0 }, { one: part`${{ documents: status.documents ?? 0 }} document`, other: part`${{ documents: status.documents ?? 0 }} documents` })}, ${{ size: status.size ?? "" }}`}
        {status.url === undefined ? null : (
          <span className="block truncate font-mono">{status.url}</span>
        )}
      </>
    );
  } else {
    warn = status.connected;
    line = <Reason reason={status.reason ?? null} scope={status.scope} message={status.message} />;
  }
  if (status?.connected === true && canChange) {
    action = (
      <Button size="sm" variant="outline" onClick={() => setDialog("off")}>
        {gt({ context: "verb, turns off the hosted knowledge base" })`Turn off`}
      </Button>
    );
  }

  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3",
        className,
      )}
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        <h2 id={headingId} className="text-sm font-medium text-foreground">
          <T>Hosted knowledge base</T>
        </h2>
        <p
          role="status"
          className={cn("text-xs", warn ? "text-warning-foreground" : "text-muted-foreground")}
        >
          {line}
        </p>
        {notice === null ? null : <p className="text-xs text-muted-foreground">{notice}</p>}
      </div>
      {action}
      {dialog === "on" ? (
        <TurnOnDialog
          environmentId={environmentId}
          onClose={() => setDialog(null)}
          onConnected={(note) => {
            setNotice(note);
            knowledge.refresh();
          }}
        />
      ) : null}
      {dialog === "off" ? (
        <TurnOffDialog
          environmentId={environmentId}
          url={status?.url}
          onClose={() => setDialog(null)}
          onDone={(deleted) => {
            setNotice(
              deleted
                ? gt`Turned off. The uploaded copy was deleted.`
                : gt`Turned off. The uploaded copy stays in your workspace.`,
            );
            knowledge.refresh();
          }}
        />
      ) : null}
    </section>
  );
}

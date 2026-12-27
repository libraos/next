import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { LibraosGatewaySignIn } from "@t3tools/contracts/libraosGateway";
import { T, useGT, useLocale, useMessages, Var } from "gt-react";
import { type FormEvent, useId, useRef, useState } from "react";

import { agentdEnvironment } from "../../lib/agentdState";
import {
  openLibraosSignInPage,
  useLibraosGateway,
  useLibraosGatewayCommands,
} from "../../lib/libraosGatewayState";
import { useAtomCommand } from "../../state/use-atom-command";
import { CommandBlock } from "../CommandBlock";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { useAmountsHidden } from "./amounts";
import { ExternalLinkButton, isLibraosJobApi } from "./GitHubAppInstall";
import { libraosConsoleUrl } from "./libraosConsole";
import { LibraosAccountNeeded } from "./LibraosSignIn";

const CONSOLE_URL = libraosConsoleUrl("/agentd");

function CloudWorkersSetupLink() {
  return (
    <a href={CONSOLE_URL} target="_blank" rel="noreferrer" className="underline">
      <T>Open Cloud Workers setup in LibraOS Console</T>
    </a>
  );
}

function ConsoleButton() {
  return (
    <ExternalLinkButton href={CONSOLE_URL}>
      <T>Create a key in LibraOS Console</T>
    </ExternalLinkButton>
  );
}

/**
 * For an account signed in to LibraOS: Console makes this device's key once the person approves in
 * the browser, and the server hands it to agentd. Nothing to copy, and no key in this client.
 */
export function CloudWorkersSignIn({
  environmentId,
  replacing,
  finishing = false,
  onConfigured,
}: {
  readonly environmentId: EnvironmentId;
  /** This machine's key was rejected: the new key replaces it. */
  readonly replacing: boolean;
  /** Asked where the person only knows they signed in: said as finishing that, with no key named. */
  readonly finishing?: boolean;
  readonly onConfigured: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const gateway = useLibraosGateway(environmentId);
  const { canChange, signInStart, signInWait, signInCancel } =
    useLibraosGatewayCommands(environmentId);
  const [signIn, setSignIn] = useState<{
    readonly busy: boolean;
    readonly waiting: LibraosGatewaySignIn | null;
    readonly error: string | null;
    readonly done: boolean;
  }>({ busy: false, waiting: null, error: null, done: false });
  if (gateway.data?.connected === false)
    return (
      <div className="space-y-2">
        <LibraosAccountNeeded
          environmentId={environmentId}
          reason={
            <T>
              Cloud Workers run your tasks on LibraOS machines, so they go on while this computer is
              off or busy.
            </T>
          }
        />
        <p className="text-muted-foreground">
          <T>Or paste an account key you created yourself:</T>
        </p>
      </div>
    );
  // A pasted model key is no account to make the key for.
  if (!canChange || gateway.data?.account == null) return null;
  const desktop = typeof window !== "undefined" && Boolean(window.desktopBridge);
  const failure = (result: Parameters<typeof squashAtomCommandFailure>[0]) =>
    thrownErrorMessage(squashAtomCommandFailure(result), m) ||
    gt`Could not reach this environment.`;

  const start = async () => {
    if (signIn.busy) return;
    setSignIn({ busy: true, waiting: null, error: null, done: false });
    const started = await signInStart({ environmentId, input: { purpose: "cloud" } });
    if (started._tag === "Failure") {
      setSignIn({ busy: false, waiting: null, error: failure(started), done: false });
      return;
    }
    // A browser blocks a window opened after an await: the web build opens it from the button.
    if (desktop) openLibraosSignInPage(started.value.verificationUriComplete);
    setSignIn({ busy: true, waiting: started.value, error: null, done: false });
    const result = await signInWait({ environmentId, input: {} });
    const failed = result._tag === "Failure";
    setSignIn({
      busy: false,
      waiting: null,
      error: failed ? failure(result) : null,
      done: !failed,
    });
    if (!failed) onConfigured?.();
  };
  const waiting = signIn.waiting;
  return (
    <div className="space-y-2">
      {signIn.done ? (
        <p role="status">
          <T>Cloud Workers are set up.</T>
        </p>
      ) : waiting !== null ? (
        <>
          <p role="status">
            {finishing ? (
              <T>
                Approve in your browser to finish signing in. Check that the page shows{" "}
                <span className="font-mono font-semibold">
                  <Var>{waiting.userCode}</Var>
                </span>
                .
              </T>
            ) : (
              <T>
                Approve in your browser to turn on Cloud Workers. Check that the page shows{" "}
                <span className="font-mono font-semibold">
                  <Var>{waiting.userCode}</Var>
                </span>
                .
              </T>
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="xs"
              onClick={() => openLibraosSignInPage(waiting.verificationUriComplete)}
            >
              {desktop ? <T>Open LibraOS again</T> : <T>Continue in browser</T>}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => void signInCancel({ environmentId, input: {} })}
            >
              <T>Cancel</T>
            </Button>
          </div>
        </>
      ) : (
        <>
          <p>
            {finishing ? (
              <T>
                Approve once in your browser and LibraOS Engine on this computer is connected to
                your account, with nothing to copy.
              </T>
            ) : replacing ? (
              <T>
                You’re signed in to LibraOS. Approve once in your browser and LibraOS Engine
                replaces this device’s Cloud Workers key with a new one, with nothing to copy.
              </T>
            ) : (
              <T>
                You’re signed in to LibraOS. Approve once in your browser and LibraOS Engine gets
                this device’s Cloud Workers key, with nothing to copy.
              </T>
            )}
          </p>
          <Button type="button" size="xs" disabled={signIn.busy} onClick={() => void start()}>
            {finishing ? (
              <T>Finish sign-in</T>
            ) : replacing ? (
              <T>Replace key</T>
            ) : (
              <T>Turn on Cloud Workers</T>
            )}
          </Button>
        </>
      )}
      {signIn.error === null ? null : (
        <p role="alert" className="wrap-anywhere text-destructive">
          {signIn.error}
        </p>
      )}
      {signIn.done || finishing ? null : (
        <p className="text-muted-foreground">
          <T>Or paste an account key you created yourself:</T>
        </p>
      )}
    </div>
  );
}

interface CloudWorkersSetupProps {
  readonly environmentId: EnvironmentId;
  /**
   * agentd has `cloud setup`; false when it can't and LibraOS Next there needs an update first;
   * undefined when it didn't offer setup. Each keeps the Console link.
   */
  readonly canConfigure: boolean | undefined;
  /** agentd is older than `cloud setup` (v0.1.15) and an upgrade of it adds setup. */
  readonly setupNeedsUpgrade: boolean | undefined;
  /** The Job API agentd would send the key to; no key is asked for while it is unknown. */
  readonly setupUrl: string | null | undefined;
  readonly onConfigured?: () => void;
  /** Shown as "Keep the current key"; unavailable once a replacement is sent. */
  readonly onCancel?: (() => void) | undefined;
  /** The Job API refused this machine's key: said first, and a new key replaces it. */
  readonly keyRejected?: boolean | undefined;
}

/**
 * Set up Cloud Workers: create an account key in Console, paste it, and agentd installs it with
 * `agentd cloud setup`. The key is read from the field at submit and kept in no React state, and
 * goes only to the Job API shown here.
 */
export function CloudWorkersSetup(props: CloudWorkersSetupProps) {
  if (props.keyRejected !== true) return <CloudWorkersSetupForm {...props} />;
  return (
    <div className="space-y-2 text-xs">
      <p role="alert" className="text-destructive">
        <T>
          LibraOS rejected this machine’s Cloud Workers key, so tasks can’t run in the cloud.
          Replace it with a new key.
        </T>
      </p>
      <CloudWorkersSetupForm {...props} />
    </div>
  );
}

function CloudWorkersSetupForm({
  environmentId,
  canConfigure,
  setupNeedsUpgrade,
  setupUrl,
  onConfigured,
  onCancel,
  keyRejected,
}: CloudWorkersSetupProps) {
  const gt = useGT();
  const locale = useLocale();
  const id = useId();
  const amountsHidden = useAmountsHidden();
  const field = useRef<HTMLInputElement>(null);
  const allowed = useAtomValue(agentdEnvironment.cloudConfigure.permissionAtom(environmentId));
  const configure = useAtomCommand(agentdEnvironment.cloudConfigure, {
    reportFailure: false,
    reportDefect: false,
  });
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<
    | { readonly ok: true; readonly balanceUsd: number | null }
    | { readonly ok: false; readonly reason: string }
    | null
  >(null);

  if (canConfigure !== true && setupNeedsUpgrade === true) {
    return (
      <div className="space-y-1.5 text-xs">
        <CloudWorkersSetupLink />
        <p>
          <T>
            To set up Cloud Workers here, LibraOS Engine needs an upgrade. Run this, then reopen
            this view:
          </T>
        </p>
        <CommandBlock command="libraos-engine upgrade" />
      </div>
    );
  }
  if (canConfigure === false) {
    return (
      <div className="space-y-1.5 text-xs">
        <CloudWorkersSetupLink />
        <p>
          <T>
            To set up Cloud Workers here, update LibraOS Next on this environment, then reopen this
            view.
          </T>
        </p>
      </div>
    );
  }
  if (canConfigure !== true) {
    return (
      <div className="space-y-1.5 text-xs">
        <CloudWorkersSetupLink />
        <p>
          <T>
            LibraOS Engine didn’t offer Cloud Workers setup to this app. Set it up in a terminal
            instead:
          </T>
        </p>
        <CommandBlock command="libraos-engine cloud setup" />
      </div>
    );
  }
  if (!setupUrl) {
    return (
      <div className="space-y-1 text-xs">
        <p>
          <T>
            LibraOS Engine didn’t say where it would send an account key, so none is asked for here.
          </T>
        </p>
        <CloudWorkersSetupLink />
      </div>
    );
  }
  const destination = setupUrl;
  const libraos = isLibraosJobApi(destination);
  if (!allowed) {
    return (
      <div className="space-y-1 text-xs">
        <p>
          <T>This connection can’t set up Cloud Workers.</T>
        </p>
        <CloudWorkersSetupLink />
      </div>
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = field.current;
    const key = input?.value.trim() ?? "";
    if (input === null || key === "" || busy) return;
    input.value = "";
    setBusy(true);
    setOutcome(null);
    const result = await configure({ environmentId, input: { key, url: destination } });
    setBusy(false);
    if (result._tag === "Failure") {
      const cause = squashAtomCommandFailure(result);
      setOutcome({
        ok: false,
        reason:
          cause instanceof Error && cause.message
            ? cause.message.replaceAll(key, "[redacted]")
            : gt`LibraOS Engine couldn’t set up Cloud Workers.`,
      });
      return;
    }
    setOutcome({ ok: true, balanceUsd: result.value.balanceUsd });
    onConfigured?.();
  }

  const balance =
    outcome?.ok === true && outcome.balanceUsd !== null && !amountsHidden
      ? new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(
          outcome.balanceUsd,
        )
      : null;
  return (
    <form className="space-y-2 text-xs" autoComplete="off" onSubmit={submit}>
      <p className="font-medium">
        <T>Set up Cloud Workers</T>
      </p>
      {/* Replacing a working key is the person's own doing: Console's key goes only where none is
          set up, or the one set up was rejected. */}
      {libraos && onCancel === undefined ? (
        <CloudWorkersSignIn
          environmentId={environmentId}
          replacing={keyRejected === true}
          onConfigured={onConfigured}
        />
      ) : null}
      <ol className="list-decimal space-y-1 ps-4">
        <li>
          {libraos ? (
            <T>Create a Cloud Workers account key in LibraOS Console.</T>
          ) : (
            <T>
              Get an account key from whoever runs the Job API at <Var>{setupUrl}</Var>. A LibraOS
              Console key won’t work there.
            </T>
          )}
        </li>
        <li>
          <T>
            Paste the key here. LibraOS Engine sends it to <Var>{setupUrl}</Var> to check it, then
            saves it in a private file on this environment’s machine.
          </T>
        </li>
      </ol>
      {libraos ? <ConsoleButton /> : null}
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-key`}>
          <T>Cloud Workers account key</T>
        </Label>
        <Input
          nativeInput
          id={`${id}-key`}
          ref={field}
          type="password"
          autoComplete="off"
          spellCheck={false}
          maxLength={4096}
          disabled={busy}
          aria-invalid={outcome?.ok === false}
          onChange={() => setOutcome(null)}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="xs" disabled={busy}>
          {busy ? <T>Setting up…</T> : <T>Set up Cloud Workers</T>}
        </Button>
        {onCancel ? (
          // Once sent, the new key is installed if it checks out: there is no keeping the old one.
          <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={onCancel}>
            <T>Keep the current key</T>
          </Button>
        ) : null}
      </div>
      {outcome?.ok === true ? (
        <p role="status">
          {balance === null ? (
            <T>Cloud Workers are set up.</T>
          ) : (
            <T>
              Cloud Workers are set up. Available LibraOS credit: <Var>{balance}</Var>
            </T>
          )}
        </p>
      ) : outcome?.ok === false ? (
        <p role="alert" className="wrap-anywhere text-destructive">
          {outcome.reason}
        </p>
      ) : null}
    </form>
  );
}

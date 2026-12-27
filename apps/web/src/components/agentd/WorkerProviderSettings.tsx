import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AgentdWorkerProvider, AgentdWorkerTool } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { useId, useState } from "react";

import { agentdEnvironment, useAgentdCommands, useAgentdWorkerProviders } from "~/lib/agentdState";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Radio, RadioGroup } from "../ui/radio-group";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { TASK_WORKERS } from "./startTask.logic";
import { type ProviderChoice, providerActionFor } from "./workerProviders.logic";

/**
 * One tool's provider: approve or bind, keep asking, or revoke. Engine runs each as the owner
 * signed in to it; the key typed here goes to Engine once and is forgotten.
 */
export function WorkerProviderEditor({
  environmentId,
  provider,
  onDone,
}: {
  readonly environmentId: EnvironmentId;
  readonly provider: AgentdWorkerProvider;
  readonly onDone: (changed: boolean) => void;
}) {
  const gt = useGT();
  const id = useId();
  const canChange = useAtomValue(
    agentdEnvironment.workerProviderAction.permissionAtom(environmentId),
  );
  const { workerProviderAction } = useAgentdCommands();
  const request = provider.requests.at(-1);
  const [choice, setChoice] = useState<ProviderChoice>(
    request !== undefined || provider.origin === null ? "always" : "ask",
  );
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const action = providerActionFor(provider, choice, url, key);
  const name = TASK_WORKERS[provider.tool];

  async function save() {
    if (action === null) return;
    setBusy(true);
    setFailure(null);
    const result = await workerProviderAction({ environmentId, input: action });
    setBusy(false);
    setKey("");
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      setFailure(
        error instanceof Error ? error.message : gt`LibraOS Engine did not change the provider.`,
      );
      return;
    }
    onDone(true);
  }

  return (
    <div className="space-y-3 text-sm">
      {request !== undefined ? (
        <p>
          {request.requester === null
            ? gt`A request asks to send ${{ name }} workers’ model requests to ${{ origin: request.origin }}.`
            : gt`${{ requester: request.requester }} asks to send ${{ name }} workers’ model requests to ${{ origin: request.origin }}.`}
        </p>
      ) : null}
      <p className="text-muted-foreground text-xs">
        <T>This applies to every project and repository on this computer.</T>
      </p>
      <RadioGroup
        aria-label={gt`${{ name }} provider`}
        value={choice}
        disabled={busy || !canChange}
        onValueChange={(next) => {
          if (next === "always" || next === "ask" || next === "revoke") setChoice(next);
        }}
      >
        <label className="flex items-start gap-2">
          <Radio value="always" className="mt-0.5" />
          <span className="flex flex-col gap-0.5">
            <span className="font-medium">
              <T>Always use this provider</T>
            </span>
            <span className="text-muted-foreground">
              <T>
                Engine tests the endpoint with the key first. Then every task uses it without
                asking.
              </T>
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2">
          <Radio value="ask" className="mt-0.5" />
          <span className="flex flex-col gap-0.5">
            <span className="font-medium">
              <T>Ask again if the endpoint changes</T>
            </span>
            <span className="text-muted-foreground">
              {request === undefined ? (
                <T>Nothing changes. Any other endpoint waits for an owner’s approval here.</T>
              ) : (
                <T>Turn this request down. Nothing changes, and the next request asks again.</T>
              )}
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2">
          <Radio value="revoke" className="mt-0.5" disabled={provider.origin === null} />
          <span className="flex flex-col gap-0.5">
            <span className="font-medium">
              <T>Revoke access</T>
            </span>
            <span className="text-muted-foreground">
              <T>Workers go back to the tool’s own sign-in.</T>
            </span>
          </span>
        </label>
      </RadioGroup>
      {choice === "always" ? (
        <div className="space-y-2">
          {request === undefined ? (
            <div className="space-y-1">
              <label htmlFor={`${id}-url`} className="font-medium text-xs">
                <T>Endpoint</T>
              </label>
              <Input
                id={`${id}-url`}
                type="url"
                placeholder="https://gateway.example.com/v1"
                value={url}
                disabled={busy}
                onChange={(event) => setUrl(event.target.value)}
              />
            </div>
          ) : null}
          <div className="space-y-1">
            <label htmlFor={`${id}-key`} className="font-medium text-xs">
              <T>Key</T>
            </label>
            <Input
              id={`${id}-key`}
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              placeholder={
                request?.keyFile !== null && request !== undefined
                  ? gt`Leave empty to use the key file the request names`
                  : gt`Paste the gateway key`
              }
              value={key}
              disabled={busy}
              onChange={(event) => setKey(event.target.value)}
            />
          </div>
        </div>
      ) : null}
      {failure !== null ? (
        <p role="alert" className="wrap-anywhere text-destructive">
          {failure}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          disabled={busy || !canChange || action === null}
          onClick={() => void save()}
        >
          {busy ? <T>Testing…</T> : <T>Save</T>}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => onDone(false)}
        >
          <T>Close</T>
        </Button>
      </div>
      {canChange ? null : (
        <p className="text-muted-foreground text-xs">
          <T>Only someone who can manage this computer’s LibraOS Engine can change providers.</T>
        </p>
      )}
    </div>
  );
}

/** A tool's provider as one line: the origin it uses, or its own sign-in. */
function WorkerProviderLine({ provider }: { readonly provider: AgentdWorkerProvider }) {
  const gt = useGT();
  if (provider.origin === null) return <T>Workers use this tool’s own sign-in.</T>;
  if (!provider.usable)
    return (
      <span className="text-destructive">
        {gt`Bound to ${{ origin: provider.origin }}, but its key can’t be used.`}
      </span>
    );
  return <>{gt`Workers send model requests to ${{ origin: provider.origin }}.`}</>;
}

/** Settings → Workers → Worker providers: Engine's bindings, approved and revoked by an owner. */
export function WorkerProviderSettings({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const providers = useAgentdWorkerProviders(environmentId);
  const [open, setOpen] = useState<AgentdWorkerTool | null>(null);
  const current = providers.data;
  if (current === null || !current.supported) return null;
  return (
    <SettingsSection id="worker-providers" title={gt`Worker providers`}>
      {current.tools.map((provider) => (
        <SettingsRow
          key={provider.tool}
          id={`worker-providers-${provider.tool}`}
          title={TASK_WORKERS[provider.tool]}
          description={
            <span className="break-words">
              <WorkerProviderLine provider={provider} />
              {provider.requests.length > 0 ? (
                <>
                  {" "}
                  <T>A request is waiting for an owner.</T>
                </>
              ) : null}
            </span>
          }
          control={
            open === provider.tool ? null : (
              <Button size="xs" variant="outline" onClick={() => setOpen(provider.tool)}>
                {provider.requests.length > 0 ? <T>Review</T> : <T>Change</T>}
              </Button>
            )
          }
        >
          {open === provider.tool ? (
            <div className="pb-3">
              <WorkerProviderEditor
                environmentId={environmentId}
                provider={provider}
                onDone={(changed) => {
                  setOpen(null);
                  if (changed) providers.refresh();
                }}
              />
            </div>
          ) : null}
        </SettingsRow>
      ))}
    </SettingsSection>
  );
}

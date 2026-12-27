import { useAtomValue } from "@effect/atom-react";
import type { AgentdCloudModelSource, AgentdCloudSetup } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useState } from "react";

import { updateClientSettings } from "~/hooks/useSettings";
import { agentdEnvironment, useAgentdCommands } from "~/lib/agentdState";
import { formatEnvironmentQueryError } from "~/state/query";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { CloudWorkersGitHubSetup } from "./CloudWorkersGitHubSetup";
import { CloudWorkersSetup } from "./CloudWorkersSetup";

/**
 * The model source Engine gives an automatic cloud task (`[cloud] model_access`, per machine:
 * tokens and keys live here). Own subscription only where this Engine runs subscription jobs.
 */
export function CloudModelSource({
  environmentId,
  setup,
  onChanged,
}: {
  readonly environmentId: EnvironmentId;
  readonly setup: AgentdCloudSetup;
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const canChange = useAtomValue(
    agentdEnvironment.setCloudModelSource.permissionAtom(environmentId),
  );
  const { setCloudModelSource } = useAgentdCommands();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const subscription = setup.subscription?.claude.supported === true;
  const value = setup.modelSource ?? "console";
  const items: Record<AgentdCloudModelSource, string> = {
    console: gt`LibraOS models`,
    subscription: gt`My subscription`,
    byok: gt`My API key`,
  };
  const change = async (modelSource: AgentdCloudModelSource) => {
    setSaving(true);
    setError(null);
    const result = await setCloudModelSource({ environmentId, input: { modelSource } });
    setSaving(false);
    if (result._tag === "Failure") setError(formatEnvironmentQueryError(result.cause, resolve));
    else onChanged();
  };
  return (
    <div className="space-y-1.5 text-xs">
      <Select
        value={value}
        items={items}
        disabled={!canChange || saving}
        onValueChange={(next) => {
          if ((next === "console" || next === "byok" || next === "subscription") && next !== value)
            void change(next);
        }}
      >
        <SelectTrigger aria-label={gt`Model source for cloud tasks`}>
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          <SelectItem value="console">{items.console}</SelectItem>
          {subscription ? <SelectItem value="subscription">{items.subscription}</SelectItem> : null}
          <SelectItem value="byok">{items.byok}</SelectItem>
        </SelectPopup>
      </Select>
      <p className="text-muted-foreground">
        {value === "console" ? (
          <T>LibraOS models draw both model use and worker time from your allowance.</T>
        ) : (
          <T>Your own subscription or API key draws only worker time from your allowance.</T>
        )}
      </p>
      {error !== null ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Step({
  done,
  title,
  children,
}: {
  readonly done: boolean;
  readonly title: React.ReactNode;
  readonly children?: React.ReactNode;
}) {
  return (
    <li className="space-y-1.5">
      <p className="flex items-center gap-1.5 font-medium">
        {done ? <CheckIcon aria-hidden className="size-3.5 text-success-foreground" /> : null}
        {title}
      </p>
      {children}
    </li>
  );
}

/**
 * Cloud Workers setup, once the account runs tasks in the cloud first: sign in (which makes the
 * cloud key), connect GitHub and install the App, then the model source. A step left undone is
 * also why Hand to a worker runs a task on this machine.
 */
export function CloudWorkersChecklist({
  environmentId,
  setup,
  onChanged,
}: {
  readonly environmentId: EnvironmentId;
  readonly setup: AgentdCloudSetup;
  readonly onChanged: () => void;
}) {
  const signedIn = setup.supported && setup.problem !== "setup";
  return (
    <section className="space-y-3 rounded-lg border border-border p-3 text-sm">
      <div className="space-y-1">
        <h3 className="font-medium">
          <T>Set up Cloud Workers</T>
        </h3>
        <p className="text-muted-foreground text-xs">
          <T>
            Until these steps are done, tasks run on this machine. You can change the model source
            later here.
          </T>
        </p>
      </div>
      <ol className="list-decimal space-y-3 ps-4">
        <Step done={signedIn} title={<T>Sign in to LibraOS</T>}>
          {signedIn ? null : setup.unreachable === true ? (
            <div className="flex items-center gap-2 text-xs">
              <p role="status" className="text-muted-foreground">
                <T>Couldn’t reach LibraOS Engine.</T>
              </p>
              <Button type="button" size="xs" variant="outline" onClick={onChanged}>
                <T>Retry</T>
              </Button>
            </div>
          ) : (
            <CloudWorkersSetup
              environmentId={environmentId}
              canConfigure={setup.canConfigure}
              setupNeedsUpgrade={setup.setupNeedsUpgrade}
              setupUrl={setup.setupUrl}
              keyRejected={setup.keyRejected}
              onConfigured={onChanged}
            />
          )}
        </Step>
        <Step done={false} title={<T>Connect GitHub and install the App on the repository</T>}>
          {signedIn ? (
            <CloudWorkersGitHubSetup
              environmentId={environmentId}
              setup={setup}
              onRetry={onChanged}
            />
          ) : (
            <p className="text-muted-foreground text-xs">
              {setup.keyRejected === true ? (
                <T>Connect GitHub once this machine’s Cloud Workers key is replaced.</T>
              ) : (
                <T>Connect GitHub after signing in.</T>
              )}
            </p>
          )}
        </Step>
        <Step done={signedIn} title={<T>Choose the model source for cloud tasks</T>}>
          {signedIn ? (
            <CloudModelSource environmentId={environmentId} setup={setup} onChanged={onChanged} />
          ) : null}
        </Step>
      </ol>
      <Button
        type="button"
        size="xs"
        variant="outline"
        onClick={() => void updateClientSettings({ agentdCloudChecklistDone: true })}
      >
        {signedIn ? <T>Done</T> : <T>Hide</T>}
      </Button>
    </section>
  );
}

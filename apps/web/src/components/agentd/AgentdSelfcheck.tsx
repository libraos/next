import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthDiagnosticsReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "~/hooks/useSettings";
import { agentdEnvironment } from "~/lib/agentdState";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { SettingsSection } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";

/**
 * The local self-check on the Diagnostics page: off until the person turns it on, absent with
 * DO_NOT_TRACK. It lists this machine's recurring problems and shows the exact report text; only
 * Send lets that text leave the machine.
 */
export function AgentdSelfcheckSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const canRead = useEnvironmentScope(environmentId, AuthDiagnosticsReadScope);
  const enabled = useEnvironmentSettings(environmentId, (s) => s.agentdSelfcheck);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const canSend = useAtomValue(agentdEnvironment.selfcheckSend.permissionAtom(environmentId));
  const send = useAtomCommand(agentdEnvironment.selfcheckSend, { reportFailure: false });
  const { data, error, isPending, refresh } = useEnvironmentQuery(
    canRead ? agentdEnvironment.selfcheck({ environmentId, input: {} }) : null,
    useMessages(),
  );
  const [showReport, setShowReport] = useState(false);
  const [sending, setSending] = useState(false);

  if (!canRead || data?.state === "doNotTrack") return null;

  async function sendReport(report: string) {
    if (sending) return;
    setSending(true);
    const result = await send({ environmentId, input: { report } });
    setSending(false);
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt`The report was not sent`,
        description: failure instanceof Error ? failure.message : undefined,
      });
      return;
    }
    setShowReport(false);
    toastManager.add({ type: "success", title: gt`Report sent. Thank you.` });
    refresh();
  }

  const problems = data?.state === "on" ? data.problems : [];
  const report = data?.state === "on" ? data.report : null;
  const left = data?.reportsLeftToday ?? 0;

  return (
    <SettingsSection title={gt`Recurring problems`}>
      <div className="space-y-4 p-4">
        <label className="flex items-start justify-between gap-3">
          <span className="grid gap-0.5">
            <span className="text-sm font-medium">
              <T>Check for recurring problems</T>
            </span>
            <span className="text-xs text-muted-foreground">
              <T>
                Groups the errors in this app's logs and LibraOS Engine's records on this computer,
                with names, paths and tokens removed. Nothing leaves the computer unless you review
                a report and click Send.
              </T>
            </span>
          </span>
          <Switch
            aria-label={gt`Check for recurring problems`}
            checked={enabled}
            onCheckedChange={(next) => updateSettings({ agentdSelfcheck: next })}
          />
        </label>

        {enabled && error !== null ? (
          <p role="alert" className="text-xs text-destructive-foreground">
            {error}
          </p>
        ) : null}
        {enabled && isPending && data?.state !== "on" ? (
          <p className="text-xs text-muted-foreground">
            <T>Checking…</T>
          </p>
        ) : null}

        {data?.state === "on" ? (
          problems.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              <T>No recurring problems in the last seven days.</T>
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {problems.map((problem) => (
                <li key={problem.fingerprint} className="flex items-start gap-3 px-3 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{problem.title}</span>
                    <span className="block text-xs text-muted-foreground">
                      {problem.kind} · {problem.fingerprint}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {gt`${{ count: problem.count }}×`}
                  </span>
                </li>
              ))}
            </ul>
          )
        ) : null}

        {data?.state === "on" ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={isPending} onClick={() => refresh()}>
              <T>Check again</T>
            </Button>
            {report !== null && problems.length > 0 ? (
              <Button size="sm" variant="outline" onClick={() => setShowReport((v) => !v)}>
                {showReport ? <T>Hide report</T> : <T>Review report</T>}
              </Button>
            ) : null}
          </div>
        ) : null}

        {showReport && report !== null && problems.length > 0 ? (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              <T>
                This is exactly what Send sends, with this computer's LibraOS account, so the team
                can count the same problem across computers.
              </T>
            </p>
            <pre className="max-h-80 overflow-auto rounded-md border border-border bg-muted/40 p-3 text-xs whitespace-pre-wrap">
              {report}
            </pre>
            {canSend ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  disabled={sending || left === 0}
                  onClick={() => void sendReport(report)}
                >
                  {sending ? <T>Sending…</T> : <T>Send</T>}
                </Button>
                <span className="text-xs text-muted-foreground">
                  {left === 0 ? (
                    <T>This computer has sent its reports for today.</T>
                  ) : (
                    <T>
                      Reports left today: <Var>{left}</Var>
                    </T>
                  )}
                </span>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                <T>This connection cannot send reports from this computer.</T>
              </p>
            )}
          </div>
        ) : null}
      </div>
    </SettingsSection>
  );
}

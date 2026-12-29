import { AgentdDefaultBudget, DEFAULT_AGENTD_BUDGET } from "@t3tools/contracts/settings";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link, useSearch } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { useId, useState } from "react";

import {
  readEnvironmentSettings,
  updateClientSettings,
  useClientSettings,
  useUpdateEnvironmentSettings,
} from "~/hooks/useSettings";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { useOptionalSettingsScope } from "../settings/SettingsScopeContext";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { AgentdStatusLines, useCloudWorkersLinked } from "./AgentdIndicator";
import { AgentdPageCloud } from "./AgentdPageCloud";
import { useAgentdState } from "./WorkerReadiness";
import { openAgentdSetupDialog, useCanSetUpAgentd } from "./AgentdSetupDialog";
import { LocalWorkerLimitRow } from "./LocalWorkerLimitRow";
import {
  CloudModelSourceSetting,
  RunTasksOnSetting,
  useCloudWorkersChecklistShown,
} from "./RunTasksOnSetting";
import { WorkerGatewaySettings } from "./WorkerGatewaySettings";
import { WorkerProviderSettings } from "./WorkerProviderSettings";
import { WorkerPermissionModeRow } from "./WorkerPermissionMode";
import { parseDefaultBudget } from "./agentdVisibility.logic";
import { budgetDollars } from "./startTask.logic";

const validBudget = Schema.is(AgentdDefaultBudget);

/**
 * Settings → Workers: every worker choice, read by Hand to a worker for its defaults. For the
 * primary machine, or the one a refused start's link names.
 */
export function WorkersSettings() {
  const gt = useGT();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const scope = useOptionalSettingsScope()?.scope;
  // Settings keeps `machine` from page to page, so only the link's own parameter makes it count here.
  const fromTask = useSearch({ strict: false }).taskMachine === true;
  const scopedEnvironmentId =
    !fromTask || scope === undefined || scope.kind === "all" || scope.kind === "unavailable"
      ? null
      : scope.environmentId;
  const environmentId = scopedEnvironmentId ?? primaryEnvironmentId;
  const { state, status } = useAgentdState(environmentId);
  const canSetUp = useCanSetUpAgentd(environmentId);
  const linked = useCloudWorkersLinked(state === "on" ? environmentId : null);
  const suggest = useClientSettings((settings) => settings.agentdSuggestWorkers);
  const budget = useClientSettings((settings) => settings.agentdDefaultBudget);
  const checklistShown = useCloudWorkersChecklistShown(environmentId);

  return (
    <SettingsPageContainer>
      <SettingsSection id="workers-status" title={gt`LibraOS Engine`}>
        <div className="space-y-3 px-3 py-3 sm:px-4">
          {environmentId === null ? null : (
            <AgentdStatusLines environmentId={environmentId} state={state} status={status} />
          )}
          {state === "not-set-up" && canSetUp && environmentId !== null ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => openAgentdSetupDialog(environmentId)}
            >
              <T>Set up LibraOS Engine</T>
            </Button>
          ) : (
            <Button size="xs" variant="outline" render={<Link to="/agentd" />}>
              <T>LibraOS Engine page</T>
            </Button>
          )}
        </div>
        {status?.setUp === true && environmentId !== null ? (
          <WorkerPermissionModeRow environmentId={environmentId} />
        ) : null}
      </SettingsSection>
      <SettingsSection id="workers" title={gt`Workers`}>
        <SettingsRow
          id="workers-suggest"
          title={gt`Suggest workers`}
          description={
            <T>
              Offer to hand a Code thread&apos;s task to a worker when a turn runs long or you send
              a message while it runs.
            </T>
          }
          control={
            <Switch
              checked={suggest}
              onCheckedChange={(checked) =>
                void updateClientSettings({ agentdSuggestWorkers: checked })
              }
              aria-label={gt`Suggest workers`}
            />
          }
        />
        <RunTasksOnSetting environmentId={environmentId} linked={linked} />
        {status?.setUp === true &&
        environmentId !== null &&
        status.maxWorkers !== undefined &&
        status.maxWorkers !== null ? (
          <LocalWorkerLimitRow
            key={status.maxWorkers}
            environmentId={environmentId}
            maxWorkers={status.maxWorkers}
            cpuCount={status.cpuCount ?? null}
            performanceCores={status.performanceCores}
            memoryBytes={status.memoryBytes}
          />
        ) : null}
        <DefaultBudgetRow
          key={budget}
          environmentId={environmentId}
          budget={budget}
          dollarBudgets={status?.dollarBudgets ?? null}
        />
      </SettingsSection>
      {status?.setUp === true && environmentId !== null ? (
        <WorkerGatewaySettings environmentId={environmentId} />
      ) : null}
      {status?.setUp === true && environmentId !== null ? (
        <WorkerProviderSettings environmentId={environmentId} />
      ) : null}
      <SettingsSection id="workers-cloud" title={gt`Cloud Workers`}>
        <SettingsRow
          id="workers-cloud-setup"
          title={gt`LibraOS account`}
          description={
            linked === true ? (
              <T>Your LibraOS account is linked. Tasks can run on LibraOS machines.</T>
            ) : (
              <T>Run tasks on LibraOS machines instead of this one.</T>
            )
          }
        >
          <div className="pb-2">
            {status?.setUp !== true || environmentId === null ? (
              <p className="text-sm text-muted-foreground">
                <T>Set up LibraOS Engine first, then link your LibraOS account here.</T>
              </p>
            ) : checklistShown ? (
              <p className="text-sm text-muted-foreground">
                <T>Finish the setup steps under Run tasks on above.</T>
              </p>
            ) : (
              <AgentdPageCloud environmentId={environmentId} />
            )}
          </div>
        </SettingsRow>
        <CloudModelSourceSetting environmentId={environmentId} />
      </SettingsSection>
    </SettingsPageContainer>
  );
}

function DefaultBudgetRow({
  environmentId,
  budget,
  dollarBudgets,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly budget: string;
  /** agentd's answer for this machine; false while it has no model prices. */
  readonly dollarBudgets: boolean | null;
}) {
  const gt = useGT();
  const id = useId();
  const saved = parseDefaultBudget(budget) ?? parseDefaultBudget(DEFAULT_AGENTD_BUDGET);
  const [minutes, setMinutes] = useState(String(saved?.minutes ?? 60));
  const [dollars, setDollars] = useState(budgetDollars(saved?.dollars ?? 5));
  const next = `${minutes.trim()}m,$${dollars.trim()}`;
  const valid = validBudget(next);
  const updateServer = useUpdateEnvironmentSettings(environmentId);
  const save = () => {
    if (!valid) return;
    if (next !== budget) void updateClientSettings({ agentdDefaultBudget: next });
    // The server's copy is the cap its chat agents hand code changes off with.
    const onServer =
      environmentId === null
        ? DEFAULT_AGENTD_BUDGET
        : readEnvironmentSettings(environmentId).agentdDefaultBudget;
    if (next !== onServer) void updateServer({ agentdDefaultBudget: next });
  };
  return (
    <SettingsRow
      id="workers-budget"
      title={gt`Default budget`}
      description={
        !valid ? (
          <span id={`${id}-hint`}>
            <T>Enter whole minutes and a dollar amount above zero.</T>
          </span>
        ) : dollarBudgets === false ? (
          <T>
            Used when LibraOS Engine has no estimate for the task. LibraOS Engine on this machine
            has no model prices, so tasks here get only the minutes; the dollar amount applies to
            Cloud Workers.
          </T>
        ) : (
          <T>Used when LibraOS Engine has no estimate for the task.</T>
        )
      }
      control={
        <div className="flex items-center gap-2">
          <Input
            aria-label={gt`Minutes`}
            aria-invalid={!valid}
            aria-describedby={valid ? undefined : `${id}-hint`}
            inputMode="numeric"
            className="w-20"
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
            onBlur={save}
          />
          <span className="text-muted-foreground text-xs">
            <T>min</T>
          </span>
          <Input
            aria-label={gt`Dollars`}
            aria-invalid={!valid}
            inputMode="decimal"
            className="w-20"
            value={dollars}
            onChange={(event) => setDollars(event.target.value)}
            onBlur={save}
          />
          <span className="text-muted-foreground text-xs">USD</span>
        </div>
      }
    />
  );
}

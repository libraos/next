import type { AgentdRunTasksOn, EnvironmentId, LibraosCloudRouteSetting } from "@t3tools/contracts";
import { T, useGT } from "gt-react";

import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { useSetLibraosCloudRoute } from "~/lib/libraosGatewayState";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsRow } from "../settings/settingsLayout";
import { paidFromCredits } from "./cloudRouting.logic";
import { useCloudRouting } from "./useCloudRouting";

/**
 * Settings → Workers' Run tasks on. With routing it is the LibraOS account's own setting, the same
 * on every machine; with an older Engine or Console it stays the choice kept on this client.
 */
export function RunTasksOnSetting({
  environmentId,
  linked,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly linked: boolean | null;
}) {
  const routing = useCloudRouting(environmentId);
  return routing.mode === "routing" && routing.route !== null ? (
    <AccountRunTasksOn
      environmentId={environmentId}
      setting={routing.route.setting ?? "local"}
      freeAccount={paidFromCredits(routing.credits)}
    />
  ) : (
    <LocalRunTasksOn linked={linked} />
  );
}

function AccountRunTasksOn({
  environmentId,
  setting,
  freeAccount,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly setting: LibraosCloudRouteSetting;
  readonly freeAccount: boolean;
}) {
  const gt = useGT();
  const change = useSetLibraosCloudRoute(environmentId);
  const items: Record<LibraosCloudRouteSetting, string> = {
    auto: freeAccount
      ? gt("Cloud Workers first, paid from credits (falls back to this machine)")
      : gt("Cloud Workers first (falls back to this machine)"),
    local: gt("This machine"),
  };
  return (
    <SettingsRow
      id="workers-run-on"
      title={gt("Run tasks on")}
      description={
        <span className="space-y-1">
          <span className="block">
            <T>
              Where Hand to a worker starts a task. Your LibraOS account keeps this for all your
              machines, and you can change it for each task.
            </T>
          </span>
          {freeAccount ? (
            <span className="block">
              <T>Without a plan, Cloud Workers are paid from your LibraOS credits.</T>
            </span>
          ) : null}
          {change.error !== null ? (
            <span role="alert" className="block text-destructive-foreground">
              {change.error}
            </span>
          ) : null}
        </span>
      }
      control={
        <Select
          value={setting}
          items={items}
          disabled={!change.canChange || change.saving}
          onValueChange={(value) => {
            if ((value === "auto" || value === "local") && value !== setting)
              void change.set(value);
          }}
        >
          <SelectTrigger aria-label={gt("Run tasks on")}>
            <SelectValue />
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value="auto">{items.auto}</SelectItem>
            <SelectItem value="local">{items.local}</SelectItem>
          </SelectPopup>
        </Select>
      }
    />
  );
}

function LocalRunTasksOn({ linked }: { readonly linked: boolean | null }) {
  const gt = useGT();
  const runTasksOn = useClientSettings((settings) => settings.agentdRunTasksOn);
  const runOnItems: Record<AgentdRunTasksOn, string> = {
    local: gt("This machine"),
    cloud: gt("Cloud Workers"),
  };
  return (
    <SettingsRow
      id="workers-run-on"
      title={gt("Run tasks on")}
      description={
        linked === true ? (
          <T>Where Hand to a worker starts a task. You can change it for each task.</T>
        ) : (
          <T>
            Cloud Workers need LibraOS Engine set up and your LibraOS account linked on the LibraOS
            Engine page.
          </T>
        )
      }
      control={
        <Select
          value={runTasksOn}
          items={runOnItems}
          onValueChange={(value) => {
            if (value === "local" || value === "cloud")
              void updateClientSettings({ agentdRunTasksOn: value });
          }}
        >
          <SelectTrigger aria-label={gt("Run tasks on")}>
            <SelectValue />
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value="local">{runOnItems.local}</SelectItem>
            <SelectItem value="cloud" disabled={linked !== true}>
              {runOnItems.cloud}
            </SelectItem>
          </SelectPopup>
        </Select>
      }
    />
  );
}

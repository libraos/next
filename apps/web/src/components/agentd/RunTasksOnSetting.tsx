import { AgentdCloudGitHubRefusal, type AgentdCloudSetup } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { LibraosCloudRouteSetting } from "@t3tools/contracts/libraosGateway";
import type { AgentdRunTasksOn } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import { T, Var, useGT } from "gt-react";

import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { useSetLibraosCloudRoute } from "~/lib/libraosGatewayState";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsRow } from "../settings/settingsLayout";
import { useCloudGitHubAccess } from "./CloudGitHubAccess";
import { isLibraosJobApi } from "./GitHubAppInstall";
import { useModalReturnDirectory } from "./taskPlan";
import { paidFromCredits } from "./cloudRouting.logic";
import { CloudModelSource, CloudWorkersChecklist } from "./CloudWorkersChecklist";
import { CloudWorkersGitHubSetup } from "./CloudWorkersGitHubSetup";
import { adminLabel } from "./threadTaskCard.logic";
import { useCloudRouting } from "./useCloudRouting";
import { useMissingUsageScopeLine } from "./useMissingUsageScopeLine";

const isGitHubRefusal = Schema.is(AgentdCloudGitHubRefusal);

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
  const gt = useGT();
  const routing = useCloudRouting(environmentId);
  const checklistShown = useCloudWorkersChecklistShown(environmentId);
  const missingScope = useMissingUsageScopeLine();
  if (routing.missingScope) {
    return (
      <SettingsRow
        id="workers-run-on"
        title={gt`Run tasks on`}
        description={missingScope}
        control={<span className="text-sm">{gt`This machine`}</span>}
      />
    );
  }
  if (routing.mode !== "routing" || routing.route === null)
    return <LocalRunTasksOn linked={linked} />;
  const setting = routing.route.setting ?? "local";
  return (
    <>
      <AccountRunTasksOn
        environmentId={environmentId}
        setting={setting}
        otherAccount={routing.otherAccount}
        freeAccount={paidFromCredits(routing.credits)}
        admin={
          routing.route.member === true
            ? (adminLabel(routing.route.admin?.name, routing.route.admin?.email) ?? "")
            : null
        }
        onChanged={routing.refreshAccount}
      />
      {checklistShown && environmentId !== null && routing.account ? (
        <div className="px-3 pb-3 sm:px-4">
          <CloudWorkersChecklist
            environmentId={environmentId}
            setup={routing.account}
            onChanged={routing.refreshAccount}
          />
        </div>
      ) : setting === "auto" && environmentId !== null && routing.account ? (
        <GitHubNotReady environmentId={environmentId} setup={routing.account} />
      ) : null}
    </>
  );
}

/** The task's card doesn't ask to connect GitHub when a task runs here for want of it: this does. */
function GitHubNotReady({
  environmentId,
  setup,
}: {
  readonly environmentId: EnvironmentId;
  readonly setup: AgentdCloudSetup;
}) {
  const cwd = useModalReturnDirectory(environmentId);
  const asked = isLibraosJobApi(setup.setupUrl) && setup.githubAvailable === true;
  const state = useCloudGitHubAccess(cwd, asked ? environmentId : null).data?.state;
  // With no chat behind the page only the account is known: where to install the app shows then.
  const unknownRepository = cwd === null && state === "connected";
  if (state === undefined || !(isGitHubRefusal(state) || unknownRepository)) return null;
  return (
    <div className="space-y-1.5 px-3 pb-3 sm:px-4">
      <p className="text-muted-foreground text-xs">
        <T>Tasks for a repository Cloud Workers can’t reach on GitHub run on this machine.</T>
      </p>
      <CloudWorkersGitHubSetup environmentId={environmentId} setup={setup} />
    </div>
  );
}

/** Cloud Workers first, on a plan or turned on: Run tasks on shows the setup steps, until done. */
export function useCloudWorkersChecklistShown(environmentId: EnvironmentId | null): boolean {
  const routing = useCloudRouting(environmentId);
  const checklistDone = useClientSettings((settings) => settings.agentdCloudChecklistDone);
  return (
    routing.mode === "routing" &&
    routing.route?.setting === "auto" &&
    !checklistDone &&
    environmentId !== null &&
    routing.account !== null
  );
}

/** Settings → Workers' model source for automatic cloud tasks; nothing without routing. */
export function CloudModelSourceSetting({
  environmentId,
}: {
  readonly environmentId: EnvironmentId | null;
}) {
  const gt = useGT();
  const routing = useCloudRouting(environmentId);
  const account = routing.account;
  if (
    routing.mode !== "routing" ||
    environmentId === null ||
    account === null ||
    account.problem === "setup"
  )
    return null;
  return (
    <SettingsRow
      id="workers-cloud-model-source"
      title={gt`Model source for cloud tasks`}
      description={
        <T>Which models a task LibraOS sends to a Cloud Worker uses. Kept on this machine.</T>
      }
      control={
        <CloudModelSource
          environmentId={environmentId}
          setup={account}
          onChanged={routing.refreshAccount}
        />
      }
    />
  );
}

function AccountRunTasksOn({
  environmentId,
  setting,
  otherAccount,
  freeAccount,
  admin,
  onChanged,
}: {
  readonly environmentId: EnvironmentId | null;
  /** The setting tasks follow: This machine when either account says so. */
  readonly setting: LibraosCloudRouteSetting;
  /** Engine's Cloud Workers account, when it says otherwise than the sign-in. */
  readonly otherAccount: LibraosCloudRouteSetting | null;
  readonly freeAccount: boolean;
  /** A team member's view: the admin ("" when unnamed) sets where the team's tasks run. */
  readonly admin: string | null;
  /** Engine's account is read again after a change: it may be another account than the sign-in. */
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const change = useSetLibraosCloudRoute(environmentId);
  const items: Record<LibraosCloudRouteSetting, string> = {
    auto: freeAccount
      ? gt`Cloud Workers first, paid from credits (falls back to this machine)`
      : gt`Cloud Workers first (falls back to this machine)`,
    local: gt`This machine`,
  };
  return (
    <SettingsRow
      id="workers-run-on"
      title={gt`Run tasks on`}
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
          {change.error !== null && admin === null ? (
            <span role="alert" className="block text-destructive-foreground">
              {change.error}
            </span>
          ) : null}
        </span>
      }
      status={
        admin === "" ? (
          <T>Your team admin sets this.</T>
        ) : admin !== null ? (
          <T>
            Your team admin, <Var>{admin}</Var>, sets this.
          </T>
        ) : otherAccount === "auto" ? (
          <T>
            Cloud Workers on this machine use another LibraOS account, which is set to Cloud Workers
            first. Tasks you hand to a worker here stay on this machine.
          </T>
        ) : otherAccount === "local" ? (
          <T>
            Cloud Workers on this machine use another LibraOS account, which is set to this machine,
            so tasks you hand to a worker run here.
          </T>
        ) : null
      }
      control={
        <Select
          value={setting}
          items={items}
          disabled={!change.canChange || change.saving || admin !== null}
          onValueChange={(value) => {
            if ((value === "auto" || value === "local") && value !== setting)
              void change.set(value).then(onChanged);
          }}
        >
          <SelectTrigger aria-label={gt`Run tasks on`}>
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
    local: gt`This machine`,
    cloud: gt`Cloud Workers`,
  };
  return (
    <SettingsRow
      id="workers-run-on"
      title={gt`Run tasks on`}
      description={
        linked === true ? (
          <T>Where Hand to a worker starts a task. You can change it for each task.</T>
        ) : (
          <T>
            Cloud Workers need LibraOS Engine set up and your LibraOS account linked under Cloud
            Workers below.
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
          <SelectTrigger aria-label={gt`Run tasks on`}>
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

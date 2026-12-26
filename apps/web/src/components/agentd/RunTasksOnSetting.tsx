import {
  agentdSshHostOfTarget,
  type AgentdRunTasksOn,
  type EnvironmentId,
  type LibraosCloudRouteSetting,
} from "@t3tools/contracts";
import { T, Var, useGT } from "gt-react";
import type { ReactNode } from "react";

import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { useSetLibraosCloudRoute } from "~/lib/libraosGatewayState";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsRow } from "../settings/settingsLayout";
import { paidFromCredits } from "./cloudRouting.logic";
import { CloudModelSource, CloudWorkersChecklist } from "./CloudWorkersChecklist";
import {
  setSshTarget,
  sshHostAddress,
  sshTargetValue,
  useSshTargets,
  type SshTargets,
} from "./sshHosts";
import { adminLabel } from "./threadTaskCard.logic";
import { useCloudRouting } from "./useCloudRouting";
import { useMissingUsageScopeLine } from "./useMissingUsageScopeLine";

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
  const ssh = useSshTargets(environmentId);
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
    return <LocalRunTasksOn environmentId={environmentId} linked={linked} ssh={ssh} />;
  const setting = routing.route.setting ?? "local";
  return (
    <>
      <AccountRunTasksOn
        environmentId={environmentId}
        ssh={ssh}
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
      ) : null}
    </>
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

/** A choice in Run tasks on: an SSH host keeps its target here; anything else clears it. */
function chooseSshTarget(
  value: unknown,
  ssh: SshTargets,
  environmentId: EnvironmentId | null,
): boolean {
  if (typeof value !== "string" || environmentId === null) return false;
  const name = agentdSshHostOfTarget(value);
  if (name !== null) {
    if (ssh.hosts.some((host) => host.name === name && host.refused === null))
      setSshTarget(environmentId, name);
    return true;
  }
  if (ssh.wanted !== null) setSshTarget(environmentId, null);
  return false;
}

/** Until the chosen host is listed and allowed, tasks start on this machine, and the select says so. */
function runOnValue(ssh: SshTargets, setting: string): string {
  if (ssh.chosen !== null) return sshTargetValue(ssh.chosen);
  return ssh.wanted !== null ? "local" : setting;
}

function SshHostItems({ ssh }: { readonly ssh: SshTargets }) {
  return ssh.hosts.map((host) => (
    <SelectItem key={host.name} value={sshTargetValue(host)} disabled={host.refused !== null}>
      <span className="flex flex-col">
        <T>
          SSH host <Var>{host.name}</Var>
        </T>
        <span className="text-xs text-muted-foreground">
          {host.refused === null ? sshHostAddress(host) : host.refused}
        </span>
      </span>
    </SelectItem>
  ));
}

/**
 * Below Run tasks on: a host that is gone or refused, with a way to stop using it, or how to add
 * one. Nothing for an older Engine.
 */
function SshHostNote({
  ssh,
  environmentId,
}: {
  readonly ssh: SshTargets;
  readonly environmentId: EnvironmentId | null;
}): ReactNode {
  const clear =
    environmentId === null ? null : (
      <Button size="xs" variant="outline" onClick={() => setSshTarget(environmentId, null)}>
        <T>Stop using it</T>
      </Button>
    );
  if (ssh.missing !== null)
    return (
      <span role="status" className="flex flex-wrap items-center gap-2">
        <span>
          <T>
            SSH host <Var>{ssh.missing}</Var> is no longer in LibraOS Engine, so tasks run on this
            machine.
          </T>
        </span>
        {clear}
      </span>
    );
  if (ssh.refused !== null)
    return (
      <span role="status" className="flex flex-wrap items-center gap-2">
        <span>
          <T>
            SSH host <Var>{ssh.refused.name}</Var> is not allowed (<Var>{ssh.refused.why}</Var>), so
            tasks run on this machine.
          </T>
        </span>
        {clear}
      </span>
    );
  if (!ssh.supported || ssh.hosts.length > 0) return null;
  return (
    <span className="block">
      <T>
        To run tasks on a computer of yours over SSH, add it with{" "}
        <code>libraos-engine env add ssh NAME user@host</code>.
      </T>
    </span>
  );
}

function AccountRunTasksOn({
  environmentId,
  ssh,
  setting,
  otherAccount,
  freeAccount,
  admin,
  onChanged,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly ssh: SshTargets;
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
  const items: Record<string, string> = {
    auto: freeAccount
      ? gt`Cloud Workers first, paid from credits (falls back to this machine)`
      : gt`Cloud Workers first (falls back to this machine)`,
    local: gt`This machine`,
    ...sshItemLabels(ssh, gt),
  };
  // A host chosen on this machine beats the account's setting here.
  const value = runOnValue(ssh, setting);
  // The account's choice is locked; the SSH host is this machine's own, so it stays choosable, and
  // the account's current choice clears it.
  const locked = !change.canChange || change.saving || admin !== null;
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
          <SshHostNote ssh={ssh} environmentId={environmentId} />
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
          value={value}
          items={items}
          disabled={locked && ssh.hosts.length === 0 && ssh.wanted === null}
          onValueChange={(next) => {
            if (chooseSshTarget(next, ssh, environmentId)) return;
            if ((next === "auto" || next === "local") && next !== setting && !locked)
              void change.set(next).then(onChanged);
          }}
        >
          <SelectTrigger aria-label={gt`Run tasks on`}>
            <SelectValue />
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value="auto" disabled={locked && setting !== "auto"}>
              {items.auto}
            </SelectItem>
            <SelectItem value="local" disabled={locked && setting !== "local"}>
              {items.local}
            </SelectItem>
            <SshHostItems ssh={ssh} />
          </SelectPopup>
        </Select>
      }
    />
  );
}

function LocalRunTasksOn({
  environmentId,
  linked,
  ssh,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly linked: boolean | null;
  readonly ssh: SshTargets;
}) {
  const gt = useGT();
  const runTasksOn = useClientSettings((settings) => settings.agentdRunTasksOn);
  const runOnItems: Record<AgentdRunTasksOn, string> = {
    local: gt`This machine`,
    cloud: gt`Cloud Workers`,
  };
  const items: Record<string, string> = { ...runOnItems, ...sshItemLabels(ssh, gt) };
  const value = runOnValue(ssh, runTasksOn);
  return (
    <SettingsRow
      id="workers-run-on"
      title={gt`Run tasks on`}
      description={
        <span className="space-y-1">
          <span className="block">
            {linked === true ? (
              <T>Where Hand to a worker starts a task. You can change it for each task.</T>
            ) : (
              <T>
                Cloud Workers need LibraOS Engine set up and your LibraOS account linked under Cloud
                Workers below.
              </T>
            )}
          </span>
          <SshHostNote ssh={ssh} environmentId={environmentId} />
        </span>
      }
      control={
        <Select
          value={value}
          items={items}
          onValueChange={(next) => {
            if (chooseSshTarget(next, ssh, environmentId)) return;
            if (next === "local" || next === "cloud")
              void updateClientSettings({ agentdRunTasksOn: next });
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
            <SshHostItems ssh={ssh} />
          </SelectPopup>
        </Select>
      }
    />
  );
}

/** The trigger's text for each host. */
function sshItemLabels(ssh: SshTargets, gt: ReturnType<typeof useGT>): Record<string, string> {
  return Object.fromEntries(
    ssh.hosts.map((host) => [sshTargetValue(host), gt`SSH host ${{ name: host.name }}`]),
  );
}

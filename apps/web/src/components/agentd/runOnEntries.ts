import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AuthSourceControlWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import { useNavigate } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react";
import { CloudIcon, ServerIcon, TerminalIcon, type LucideIcon } from "lucide-react";

import type { DraftId } from "../../composerDraftStore";
import { useAgentdWorkspaceDefaults, useAgentdWorkspaces } from "../../lib/agentdState";
import { useLibraosGateway } from "../../lib/libraosGatewayState";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentsDenyingScope } from "../../state/session";
import { cloudMachinesAtom } from "./cloudMachines";
import { chooseCloud, setRunOnTarget, useRunOnTarget } from "./cloudRun";
import { offersCloud } from "./cloudRun.logic";
import { isOnCompanyGateway, isOwnChoice } from "./companyCloud.logic";

/**
 * An entry of a new thread's Run on menu. With `target`, it is something the draft runs on (Cloud,
 * or a machine the project is added to on send) and reads as chosen; else it opens a way to get
 * another machine, at the end of the menu.
 */
export interface RunOnEntry {
  readonly id: string;
  readonly label: string;
  readonly icon: LucideIcon;
  /** Drawn with the machine's own icon, like the machines above it. */
  readonly machine?: EnvironmentMachineKind;
  /**
   * The saved environment it stands for, listed only as this entry: a machine to add the project
   * to, or Cloud's own workspace. `selects`: choosing it picks that environment, which is
   * connected and has the project, instead of `open`.
   */
  readonly environment?: { readonly id: EnvironmentId; readonly selects: boolean };
  /** This computer's machine, Local in the menu. */
  readonly local?: boolean;
  readonly open: () => void;
  /** `blocked`: why it can't be chosen now, shown beside it. */
  readonly target?: {
    readonly selected: boolean;
    readonly first: boolean;
    readonly blocked?: string;
  };
}

/** Asks Settings → Environments to open its add dialog on SSH. */
export const addSshRequestedAtom = Atom.make(false).pipe(Atom.withLabel("add-ssh-requested"));

const NONE: readonly RunOnEntry[] = [];
const NO_MACHINES: readonly { readonly environmentId: EnvironmentId }[] = [];

/**
 * `draftId` is null for a started thread, which stays on its machine. Every other machine is
 * listed, a connected workspace too: choosing one adds the project there on send, and one that
 * can't take it says why. `projectMachines` already have the project and are listed above.
 * `current` is the machine the draft is on: Cloud reads chosen while it is Cloud's workspace.
 */
export function useRunOnEntries(
  draftId: DraftId | null,
  project: EnvironmentProject | null = null,
  projectMachines: readonly { readonly environmentId: EnvironmentId }[] = NO_MACHINES,
  current: EnvironmentId | null = null,
): readonly RunOnEntry[] {
  const gt = useGT();
  const navigate = useNavigate();
  const requestSsh = useAtomSet(addSshRequestedAtom);
  // LibraOS Engine beside the primary server opens workspaces; a hosted page has neither.
  const primary = usePrimaryEnvironmentId();
  // Connecting a workspace runs commands and a browser sign-in beside Engine: the desktop app only.
  const engine = draftId !== null && window.desktopBridge ? primary : null;
  const account = useLibraosGateway(engine, engine !== null).data?.account?.email ?? null;
  const asked = engine !== null && account !== null ? engine : null;
  const workspaces = useAgentdWorkspaces(asked).data;
  const defaults = useAgentdWorkspaceDefaults(asked).data;
  const { target: chosen, company } = useRunOnTarget(draftId);
  const { environments } = useEnvironments();
  // A session not read yet (a relay still connecting) is no refusal; only the host's answer is.
  const cannotClone = useEnvironmentsDenyingScope(environments, AuthSourceControlWriteScope);
  const cloudMachines = useAtomValue(cloudMachinesAtom);
  if (draftId === null) return NONE;
  const hasProject = new Set([
    project?.environmentId,
    ...projectMachines.map((machine) => machine.environmentId),
  ]);
  const hasRemote = Boolean(project?.repositoryIdentity?.locator.remoteUrl);
  const entries: RunOnEntry[] = [];
  const canOpen =
    isOnCompanyGateway(company) ||
    isOwnChoice(company) ||
    (workspaces?.state === "listed" &&
      (workspaces.workspaces.some((workspace) => workspace.localKey) ||
        (defaults !== null && offersCloud(defaults))));
  // A chosen target stays listed and shown while its row would otherwise go (a failed workspace
  // list, the project now there): Send goes to it, so the menu must say so.
  const cloudAccount = account ?? (chosen?.kind === "cloud" ? chosen.account : null);
  // Cloud's workspace already a machine here: Cloud is that machine, never listed twice.
  const cloudMachine = environments.find(
    (machine) => cloudMachines.get(machine.environmentId)?.cloud,
  );
  // Engine hasn't said that this is where Cloud runs now, so its steps ask it first (core#2145).
  const guessed =
    cloudMachine !== undefined && cloudMachines.get(cloudMachine.environmentId)?.guessed === true;
  const cloudReady =
    cloudMachine !== undefined &&
    cloudMachine.connection.phase === "connected" &&
    hasProject.has(cloudMachine.environmentId);
  if (((canOpen || chosen?.kind === "cloud") && cloudAccount !== null) || cloudReady)
    entries.push({
      id: "cloud",
      label: gt`Cloud`,
      icon: CloudIcon,
      ...(cloudMachine === undefined
        ? {}
        : { environment: { id: cloudMachine.environmentId, selects: cloudReady && !guessed } }),
      // Not ready (saved, or without the project): the steps wake it and bring the project.
      open: () => {
        if (cloudAccount !== null) chooseCloud(draftId, cloudAccount);
      },
      target: {
        selected:
          chosen?.kind === "cloud" ||
          (chosen === undefined &&
            cloudMachine !== undefined &&
            current === cloudMachine.environmentId),
        first: true,
        ...(guessed && cloudAccount === null
          ? { blocked: gt`LibraOS Engine hasn’t said where new workspaces open` }
          : {}),
      },
    });
  const cloudListed = entries.length > 0;
  for (const machine of environments) {
    const chosenHere = chosen?.kind === "machine" && chosen.environmentId === machine.environmentId;
    if (hasProject.has(machine.environmentId) && !chosenHere) continue;
    if (cloudListed && machine === cloudMachine && !chosenHere) continue;
    const blocked = !hasRemote
      ? gt`This project has no Git remote to clone there`
      : machine.connection.phase !== "connected"
        ? gt`Not connected`
        : machine.serverConfig === null
          ? gt`Still loading`
          : cannotClone.has(machine.environmentId)
            ? gt`This app can’t add projects there`
            : undefined;
    entries.push({
      id: `machine:${machine.environmentId}`,
      label: machine.label,
      icon: ServerIcon,
      machine: resolveEnvironmentMachineKind(machine.serverConfig),
      environment: { id: machine.environmentId, selects: false },
      ...(machine.environmentId === primary ? { local: true } : {}),
      open: () =>
        setRunOnTarget(draftId, { kind: "machine", environmentId: machine.environmentId }),
      target: {
        selected: chosenHere,
        first: false,
        ...(blocked === undefined ? {} : { blocked }),
      },
    });
  }
  if (primary !== null)
    entries.push({
      id: "cloud-workspaces",
      label: gt`Cloud workspaces…`,
      icon: CloudIcon,
      open: () => void navigate({ to: "/machines", hash: "agentd-workspaces" }),
    });
  // Only the desktop app can open SSH tunnels.
  if (window.desktopBridge)
    entries.push({
      id: "add-ssh",
      label: gt`Add SSH connection…`,
      icon: TerminalIcon,
      open: () => {
        requestSsh(true);
        void navigate({ to: "/settings/connections" });
      },
    });
  return entries;
}

import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";

import { useCommandPaletteStore } from "../../commandPaletteStore";
import { getClientSettings } from "../../hooks/useSettings";
import {
  buildSidebarProjectSnapshots,
  resolveSidebarProjectScope,
} from "../../sidebarProjectGrouping";
import { readProjects, subscribeProjects } from "../../state/entities";
import { useUiStateStore } from "../../uiStateStore";
import type { CommandPaletteOpenIntent } from "../CommandPalette.logic";

let awaited: {
  intent: CommandPaletteOpenIntent;
  onAdded: (ref: ScopedProjectRef) => void;
} | null = null;

/**
 * Runs `onAdded` once if the Add project palette now open adds a project. Every opening has its
 * own intent object and closing clears it, so a cancelled palette leaves nothing to run.
 */
export function onPaletteProjectAdded(onAdded: (ref: ScopedProjectRef) => void): void {
  const intent = useCommandPaletteStore.getState().openIntent;
  awaited = intent?.kind === "add-project" ? { intent, onAdded } : null;
}

export function notifyProjectAdded(ref: ScopedProjectRef): void {
  const current = awaited;
  awaited = null;
  if (current?.intent === useCommandPaletteStore.getState().openIntent) current?.onAdded(ref);
}

let stopShowing = () => {};

/**
 * Adds a new project to the sidebar's project scope when that scope would hide it. The project
 * arrives after its add, and its group key changes once its repository is known, so this follows
 * the latest added project until then or until the person takes it out of the scope.
 */
export function showAddedProject(ref: ScopedProjectRef): void {
  stopShowing();
  let addedKey: string | null = null;
  const show = () => {
    const projects = readProjects();
    const project = projects.find(
      (candidate) =>
        candidate.environmentId === ref.environmentId && candidate.id === ref.projectId,
    );
    const { sidebarProjectScopeKeys, sidebarExcludedEnvironmentIds, setSidebarProjectScopeKeys } =
      useUiStateStore.getState();
    if (addedKey !== null && (!project || !sidebarProjectScopeKeys.includes(addedKey))) {
      stopShowing();
      return;
    }
    if (!project) return;
    const settings = selectProjectGroupingSettings(getClientSettings());
    const groups = buildSidebarProjectSnapshots({
      projects,
      excludedEnvironmentIds: new Set(sidebarExcludedEnvironmentIds),
      groupScratchProjects: true,
      settings,
      primaryEnvironmentId: null,
      resolveEnvironmentLabel: () => null,
    });
    const group = groups.find((candidate) =>
      candidate.memberProjectRefs.some(
        (member) =>
          member.environmentId === ref.environmentId && member.projectId === ref.projectId,
      ),
    );
    const chosenKeys = sidebarProjectScopeKeys.filter((key) => key !== addedKey);
    const chosen = resolveSidebarProjectScope({ groups, keys: chosenKeys, settings });
    const showsAll = addedKey === null && chosen.scopedProjectKeys === null;
    const alreadyShown = chosen.scopedProjectKeys?.has(`${ref.environmentId}:${ref.projectId}`);
    if (!group || showsAll || alreadyShown) {
      if (alreadyShown) setSidebarProjectScopeKeys(chosenKeys);
      stopShowing();
      return;
    }
    addedKey = group.projectKey;
    setSidebarProjectScopeKeys([...chosenKeys, addedKey]);
    if (project.repositoryIdentity != null) stopShowing();
  };
  const unsubscribe = subscribeProjects(show);
  stopShowing = () => {
    unsubscribe();
    stopShowing = () => {};
  };
  show();
}

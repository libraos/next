import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { isLibraosGatewayInstanceId } from "@t3tools/contracts/libraosGateway";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { msg } from "gt-react";

import { m } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { type ComposerThreadTarget, useComposerDraftStore } from "../../composerDraftStore";
import { agentdEnvironment } from "../../lib/agentdState";
import { hasExplicitComposerModelSelection } from "../../lib/chatThreadActions";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { readProject } from "../../state/entities";
import { readEnvironment, readEnvironmentProviders } from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { maySendTo } from "./cloudAccounts";
import { hasWorkspaceGateway } from "./cloudGateway.logic";
import { cloudMachinesAtom } from "./cloudMachines";

/** The machine is a workspace on the person's own gateway, whose agents it lists by now. */
export const listsOwnGateway = (environmentId: ScopedProjectRef["environmentId"]) =>
  hasWorkspaceGateway(readEnvironmentProviders(environmentId) ?? []);

/**
 * The person picked what this draft runs on: a model, or several at once (`choice`). Any other
 * model it shows is a default, which a workspace on its own gateway replaces with its own.
 */
export const pickedModel = (
  target: ComposerThreadTarget,
  choice: ReadonlyArray<ModelSelection> | null,
) =>
  choice !== null ||
  hasExplicitComposerModelSelection(useComposerDraftStore.getState().getComposerDraft(target));

/**
 * Where the model a new thread of the project starts with stands on such a workspace: its gateway's
 * agents aren't listed yet, no default is chosen, the default's agent still loads, or the default.
 */
function ownDefaultState(
  ref: ScopedProjectRef,
): "unlisted" | "unchosen" | "loading" | ModelSelection {
  const settings = readEnvironment(ref.environmentId)?.serverConfig?.settings;
  if (settings === undefined || !listsOwnGateway(ref.environmentId)) return "unlisted";
  const selection = resolveProjectSettings(settings, ref.projectId, readProject(ref) ?? undefined)
    .settings.defaultModelSelection;
  // A LibraOS default is left from before the workspace moved to its own gateway.
  if (selection === null || isLibraosGatewayInstanceId(selection.instanceId)) return "unchosen";
  const agent = providerInstanceEntriesFor(
    readEnvironmentProviders(ref.environmentId) ?? [],
    settings,
    ref.projectId,
  ).find((entry) => entry.instanceId === selection.instanceId);
  if (agent?.enabled === false) return "unchosen";
  return agent?.isAvailable && agent.models.some((model) => model.slug === selection.model)
    ? selection
    : "loading";
}

/** The default a Send with no model picked goes to there; null while there is none, or elsewhere. */
export function ownGatewayDefault(ref: ScopedProjectRef): ModelSelection | null {
  const state = ownDefaultState(ref);
  return typeof state === "string" ? null : state;
}

export const ownDefaultLoads = (ref: ScopedProjectRef) => ownDefaultState(ref) === "loading";

// A gateway that doesn't answer Engine holds up the wait itself no longer than this.
const RENEW_WAIT_MS = 30_000;

/**
 * Before a wait for the models of a running workspace on its own gateway that lists none: its key
 * can have ended since it woke, and nothing else gets it a new one (core#2209). LibraOS Engine is
 * asked once. Any answer leaves the wait as it is: an Engine without the command, one that is busy,
 * or a key that still works.
 */
export async function renewOwnGatewayKey(environmentId: ScopedProjectRef["environmentId"]) {
  const name = appAtomRegistry.get(cloudMachinesAtom).get(environmentId)?.workspace;
  const engine = appAtomRegistry.get(primaryEnvironmentIdAtom);
  if (name === undefined || engine === null || listsOwnGateway(environmentId)) return;
  if (!(await maySendTo(environmentId))) return;
  await new Promise<void>((resolve) => {
    const settle = () => {
      stop();
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(settle, RENEW_WAIT_MS);
    const stop = appAtomRegistry.subscribe(
      environmentPresentations.providersByEnvironmentAtom,
      () => {
        if (listsOwnGateway(environmentId)) settle();
      },
    );
    void runAtomCommand(
      appAtomRegistry,
      agentdEnvironment.workspaceAction,
      { environmentId: engine, input: { name, action: "renewKey" } },
      { reportFailure: false },
    ).finally(settle);
  });
}

// The default is chosen right after the agents are listed, and some gateways offer none.
const WAIT_MS = { unlisted: 90_000, unchosen: 10_000, loading: 30_000 };
const LONGEST_WAIT_MS = 120_000;

/**
 * Waits for the workspace's own gateway: its default model, or with `listed` only its agents.
 * Resolves true once it is there, false when it doesn't come in time.
 */
export async function waitForOwnGateway(
  ref: ScopedProjectRef,
  until: "default" | "listed" = "default",
): Promise<boolean> {
  const missing = () => {
    const state = ownDefaultState(ref);
    return typeof state !== "string" || (until === "listed" && state !== "unlisted") ? null : state;
  };
  if (missing() === "unlisted") await renewOwnGatewayKey(ref.environmentId);
  const first = missing();
  if (first === null) return true;
  let waitsFor = first;
  return new Promise((resolve) => {
    const settle = (value: boolean) => {
      for (const stop of stops) stop();
      window.clearTimeout(timer);
      window.clearTimeout(longest);
      resolve(value);
    };
    // Each state gets its own time, within one limit however often they change.
    const wait = (state: keyof typeof WAIT_MS) =>
      window.setTimeout(() => settle(false), WAIT_MS[state]);
    let timer = wait(waitsFor);
    const longest = window.setTimeout(() => settle(false), LONGEST_WAIT_MS);
    const check = () => {
      const now = missing();
      if (now === waitsFor) return;
      if (now === null) return settle(true);
      waitsFor = now;
      window.clearTimeout(timer);
      timer = wait(now);
    };
    const stops = [
      appAtomRegistry.subscribe(environmentPresentations.presentationsAtom, check),
      appAtomRegistry.subscribe(environmentPresentations.providersByEnvironmentAtom, check),
    ];
  });
}

export const ownGatewayModelsLate = (machine: string) =>
  m(
    msg`The models on ${{ machine }} haven’t appeared yet. If Retry doesn’t help, save the workspace on Machines, then wake it.`,
  );

import { useAtomValue } from "@effect/atom-react";
import { executeAtomQuery, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { AgentdWorkspace, AgentdWorkspaceState } from "@t3tools/contracts/agentd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as Equal from "effect/Equal";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-react";
import { useEffect } from "react";
import { create } from "zustand";

import { environmentCatalog } from "~/connection/catalog";
import { m } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  type ComposerThreadTarget,
  type DraftId,
  composerDraftHasUserContent,
  composerTargetKey,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { agentdEnvironment, useAgentdWorkspaces } from "../../lib/agentdState";
import { readEnvironment, usePrimaryEnvironmentId } from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { watchComposerSendEdits } from "../chat/preparingComposerImages";
import {
  isInDoubt,
  listedSignInAtom,
  mayBeAnothers,
  maySendTo,
  sendOnceKnown,
  useKeptApart,
} from "./cloudAccounts";
import { machineWorkspacesAtom } from "./cloudMachines";
import {
  draftPlace,
  HELD_WAIT_MS,
  modelsKey,
  notConnectedReason,
  useRunOnStore,
  waitForEnvironment,
  wakeCloudWorkspace,
} from "./cloudRun";
import { standingOf } from "./cloudRun.logic";
import { modelsLoad, readModelsThere, waitForModelsThere } from "./companyModel";
import {
  listsOwnGateway,
  ownDefaultLoads,
  ownGatewayDefault,
  pickedModel,
  waitForOwnGateway,
} from "./ownGatewayDefault";
import {
  connectWorkspaceMachine,
  unansweredWorkspaceError,
  workspaceConnectCommands,
  workspaceRoute,
} from "./workspaceConnect";

/** A thread's machine that is one of this computer's Cloud workspaces, as the gateway last said. */
export interface CloudMachine {
  /** The environment beside LibraOS Engine, which wakes it. */
  readonly engine: EnvironmentId;
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly state: AgentdWorkspaceState;
}

// Saved, or on its way to or from it: the machine inside is stopped, and only a wake brings it back.
const SAVED: ReadonlySet<AgentdWorkspaceState> = new Set([
  "saving",
  "saved",
  "saved_at_limit",
  "waking",
]);
// The gateway's state may still change on its own: read again while the machine is offline.
const SETTLED: ReadonlySet<AgentdWorkspaceState> = new Set(["saved", "saved_at_limit"]);
const RECHECK_MS = 15_000;

export const isSavedMachine = (machine: CloudMachine | null): machine is CloudMachine =>
  machine !== null && SAVED.has(machine.state);

/**
 * The Cloud workspace `environmentId` is the machine of, read from Engine only while it is given:
 * a thread asks only once its machine is offline. Null for SSH, local and any other machine.
 */
export function useCloudMachine(environmentId: EnvironmentId | null): CloudMachine | null {
  const primary = usePrimaryEnvironmentId();
  const engine = environmentId !== null && environmentId !== primary ? primary : null;
  const listed = useAgentdWorkspaces(engine);
  const workspace =
    listed.data?.state === "listed"
      ? listed.data.workspaces.find((each) => each.environmentId === environmentId)
      : undefined;
  const machine =
    engine === null || environmentId === null || workspace === undefined
      ? null
      : { engine, environmentId, name: workspace.name, state: workspace.state };
  const recheck = machine !== null && !SETTLED.has(machine.state);
  const { refresh } = listed;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads Engine's list again while an offline workspace's state can still change at the gateway
  useEffect(() => {
    if (!recheck) return;
    const timer = window.setInterval(refresh, RECHECK_MS);
    return () => window.clearInterval(timer);
  }, [recheck, refresh]);
  return machine;
}

interface CloudWakeState {
  /**
   * By machine: a wake under way (`error` null), or why the last one failed. `connects`: its
   * workspace runs, and is connected again instead; `userCode` while the browser waits for them.
   */
  readonly wakes: Readonly<
    Record<
      string,
      { readonly error: string | null; readonly connects?: true; readonly userCode?: string }
    >
  >;
  /** By composer target: a Send waiting for its machine to wake; `back` once it has. */
  readonly queued: Readonly<
    Record<string, { readonly environmentId: EnvironmentId; readonly back: boolean }>
  >;
}

export const useCloudWakeStore = create<CloudWakeState>(() => ({ wakes: {}, queued: {} }));

function setKeyed<K extends keyof CloudWakeState>(
  key: K,
  id: string,
  value: CloudWakeState[K][string] | null,
) {
  useCloudWakeStore.setState((state) => {
    const { [id]: _previous, ...rest } = state[key];
    return { [key]: value === null ? rest : { ...rest, [id]: value } } as Partial<CloudWakeState>;
  });
}

/** Saved, waking, or a wake of it here: its own banner shows in place of "reconnecting". */
export function replacesUnavailableBanner(
  machine: CloudMachine | null,
  wake: CloudWakeState["wakes"][string] | undefined,
): machine is CloudMachine {
  return machine !== null && (SAVED.has(machine.state) || wake !== undefined);
}

export function useReplacesUnavailableBanner(machine: CloudMachine | null): boolean {
  const wake = useCloudWakeStore((state) =>
    machine === null ? undefined : state.wakes[machine.environmentId],
  );
  const keptApart = useKeptApart(machine?.environmentId ?? null) !== null;
  return keptApart || replacesUnavailableBanner(machine, wake);
}

export const clearWakeError = (environmentId: EnvironmentId) =>
  setKeyed("wakes", environmentId, null);

/** Reconnects at once rather than at the connection's next retry; a disconnected one is turned on. */
export async function reconnect(environmentId: EnvironmentId) {
  await (readEnvironment(environmentId)?.entry.enabled === false
    ? runAtomCommand(
        appAtomRegistry,
        environmentCatalog.setEnabled,
        { environmentId, enabled: true },
        { reportFailure: false },
      )
    : runAtomCommand(appAtomRegistry, environmentCatalog.retryNow, environmentId, {
        reportFailure: false,
      }));
}

const wakes = new Map<EnvironmentId, Promise<string | null>>();

/**
 * One wake or connect at a time for each machine: another joins it. Resolves null once `steps` are
 * through, else with the reason they threw, which its banner shows.
 */
function bringBack(
  { engine, environmentId }: CloudMachine,
  kind: { readonly connects?: true },
  steps: () => Promise<void>,
): Promise<string | null> {
  const under = wakes.get(environmentId);
  if (under !== undefined) return under;
  setKeyed("wakes", environmentId, { ...kind, error: null });
  const run = (async () => {
    try {
      await steps();
      setKeyed("wakes", environmentId, null);
      return null;
    } catch (cause) {
      const error = cause instanceof Error ? cause.message : m(msg("An error occurred."));
      setKeyed("wakes", environmentId, { ...kind, error });
      return error;
    } finally {
      wakes.delete(environmentId);
      // The list read while it was offline says saved; the next offline spell reads it again.
      appAtomRegistry.refresh(agentdEnvironment.workspaces({ environmentId: engine, input: {} }));
    }
  })();
  wakes.set(environmentId, run);
  return run;
}

/**
 * Wakes the workspace with Run on → Cloud's own wake, then waits for its machine to answer again.
 * Resolves null once it does, else with the reason, which the gateway gives for a refused wake.
 */
export const wakeCloudMachine = (machine: CloudMachine): Promise<string | null> =>
  bringBack(machine, {}, async () => {
    const { engine, environmentId, name } = machine;
    await wakeCloudWorkspace(engine, name);
    await reconnect(environmentId);
    if (!(await waitForEnvironment(environmentId)))
      throw new Error(
        m(
          msg`Your cloud workspace woke, but ${{ machine: readEnvironment(environmentId)?.label ?? name }} didn’t answer. Wake it again, or connect it again from Machines.`,
        ),
      );
  });

/**
 * Whether the machine answers the plain retry just asked for: false as soon as one more try has
 * failed, so that a connection that only dropped is back before anything else is done about it.
 */
async function answersRetry(environmentId: EnvironmentId): Promise<boolean> {
  const state = environmentCatalog.stateAtom(environmentId);
  const read = () => AsyncResult.getOrElse(appAtomRegistry.get(state), () => null);
  const before = read()?.lastFailure ?? null;
  const failed = Promise.withResolvers<false>();
  const check = () => {
    const now = read();
    const again = now?.phase === "backoff" && now.lastFailure !== before;
    if (again || now?.phase === "blocked") failed.resolve(false);
  };
  const stop = appAtomRegistry.subscribe(state, check);
  check();
  try {
    return await Promise.race([waitForEnvironment(environmentId, HELD_WAIT_MS), failed.promise]);
  } finally {
    stop();
  }
}

/**
 * Connects a running workspace whose machine doesn't answer, as Reconnect on Machines does: a good
 * registration is used again, and one LibraOS dropped is made anew (core#2268). `asks`: the person
 * pressed for it. Without that no browser opens, and a Connect that needs one is left to them.
 */
const connectCloudMachine = (machine: CloudMachine, asks: boolean): Promise<string | null> =>
  bringBack(machine, { connects: true }, async () => {
    const { engine, environmentId, name } = machine;
    if (await answersRetry(environmentId)) return;
    // Switched off in Environments, removed, or another account's by now: it stays so.
    const wanted = () =>
      readEnvironment(environmentId)?.entry.enabled === true && !mayBeAnothers(environmentId);
    const commands = workspaceConnectCommands(engine, name);
    const status = await commands.machine("status");
    if (status?.kind !== "status") throw new Error(unansweredWorkspaceError().message);
    const held = status.environmentId === environmentId && status.disconnecting === undefined;
    if (!held || !wanted()) return;
    const answer = await connectWorkspaceMachine({
      name,
      commands,
      previous: workspaceRoute(environmentId, status.relayHostId),
      onSignIn: asks
        ? (userCode) =>
            setKeyed("wakes", environmentId, {
              connects: true,
              error: null,
              ...(userCode === null ? {} : { userCode }),
            })
        : null,
      wanted,
    });
    if (answer.kind === "browser" || answer.kind === "interrupted") return;
    if (!asks && answer.kind === "error" && answer.error.code === "sign_in_needed") return;
    if (answer.kind !== "connected") throw new Error(notConnectedReason(answer));
    // One that had to take another identity is another machine from here on.
    if (answer.environmentId !== environmentId || (await waitForEnvironment(environmentId))) return;
    throw new Error(
      m(
        msg`${{ machine: readEnvironment(environmentId)?.label ?? name }} didn’t answer. Check that it is on, then retry.`,
      ),
    );
  });

/** A running workspace that the account signed in here connected: only that is connected again. */
const isTheirsRunning = (workspace: AgentdWorkspace) =>
  workspace.state === "running" &&
  workspace.connectedWith?.signedIn === true &&
  standingOf(workspace) === "ours";

/**
 * Beside the plain retry of a Cloud workspace's machine, which is all that a dropped connection
 * needs: Engine is asked again, as the list read when the machine went offline can predate a save.
 * A saved workspace is woken, and a running one that still doesn't answer is connected again.
 */
export async function retryCloudMachine(machine: CloudMachine): Promise<void> {
  const listed = await executeAtomQuery(
    appAtomRegistry,
    agentdEnvironment.workspaces({ environmentId: machine.engine, input: {} }),
    { reportFailure: false, refresh: true },
  );
  const workspace =
    listed._tag === "Success" && listed.value.state === "listed"
      ? listed.value.workspaces.find((each) => each.name === machine.name)
      : undefined;
  if (workspace === undefined) return;
  if (SAVED.has(workspace.state)) await wakeCloudMachine(machine);
  else if (isTheirsRunning(workspace) && workspace.environmentId === machine.environmentId)
    await connectCloudMachine(machine, true);
}

/** By machine: the last sign-in here after which it was looked at. */
const lookedAt = new Map<EnvironmentId, number>();

/**
 * When a sign-in ends on LibraOS, the addresses of its workspaces end with it, and no plain retry
 * brings their machines back (core#2268). So once after each sign-in here, those of that account
 * that are offline while their workspace runs are connected again. A saved one waits for its wake.
 */
export function CloudReconnectKeeper({ engine }: { readonly engine: EnvironmentId }) {
  const signIn = useAtomValue(listedSignInAtom);
  const workspaces = useAtomValue(machineWorkspacesAtom);
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- connects machines again after a sign-in, once LibraOS Engine's list and this app's connections say which need it
  useEffect(() => {
    for (const workspace of workspaces) {
      if (workspace.environmentId === undefined) continue;
      const environmentId = EnvironmentId.make(workspace.environmentId);
      const presentation = presentations.get(environmentId);
      if (presentation === undefined || environmentId === engine) continue;
      const { phase } = presentation.connection;
      const failed = useCloudWakeStore.getState().wakes[environmentId]?.error != null;
      // Back some other way, so why it couldn't be brought back is of no use any more.
      if (phase === "connected" && failed) clearWakeError(environmentId);
      if (signIn === null || lookedAt.get(environmentId) === signIn) continue;
      const settled =
        phase === "connected" || SAVED.has(workspace.state) || !presentation.entry.enabled;
      const offline = phase === "reconnecting" || phase === "error";
      if (!settled && !(offline && isTheirsRunning(workspace))) continue;
      lookedAt.set(environmentId, signIn);
      if (settled) continue;
      const { name, state } = workspace;
      void reconnect(environmentId).then(() =>
        connectCloudMachine({ engine, environmentId, name, state }, false),
      );
    }
  }, [engine, presentations, signIn, workspaces]);
  return null;
}

/** The machine, project and Run on choice of a new thread's draft; a thread's own never change. */
const placeOf = (target: ComposerThreadTarget) =>
  typeof target === "string"
    ? `${draftPlace(target)}\n${JSON.stringify(useRunOnStore.getState().targets[target] ?? null)}`
    : null;

/** The composer's multiple-model choice, kept apart from its draft (`draftFanoutSelectionsAtom`). */
export type ModelSelections = Atom.Atom<ReadonlyArray<ModelSelection> | null>;

/** The models a Send goes to now, as the composer resolves them against its machine's providers. */
export type SendsTo = () => ReadonlyArray<ModelSelection>;

/**
 * How a queued Send ends: it goes out; it was edited, rechosen or moved meanwhile; its machine came
 * back without one of its models ready, and the composer now resolves another one; its machine is
 * a workspace on its own gateway, which has none to send it to (core#2138); or the company gateway
 * lacks the model `missing` names (core#2179).
 */
export type QueuedSendEnd =
  | "ready"
  | "edited"
  | "unavailable"
  | "own-gateway"
  | { readonly missing: string };

/**
 * The project of a new thread's draft with no model picked: on a workspace on its own gateway its
 * Send goes to that gateway's default (core#2138). Null for a picked model or a started thread.
 */
export function unpickedDraftProject(
  target: ComposerThreadTarget,
  selections: ModelSelections,
): ScopedProjectRef | null {
  if (typeof target !== "string" || pickedModel(target, appAtomRegistry.get(selections)))
    return null;
  const draft = useComposerDraftStore.getState().getDraftSession(target);
  return draft === null ? null : scopeProjectRef(draft.environmentId, draft.projectId);
}

/** What a queued Send of a new thread goes out with, and how it was picked; null for a thread's. */
export function queuedDraftSend(
  target: ComposerThreadTarget,
  selections: ModelSelections,
  sendsTo: SendsTo,
) {
  if (typeof target !== "string") return null;
  const draft = useComposerDraftStore.getState().getDraftSession(target);
  return draft === null
    ? null
    : {
        models: sendsTo(),
        picked: pickedModel(target, appAtomRegistry.get(selections)),
        from: draft.environmentId,
      };
}

const useHeldModelStore = create<Readonly<Record<string, ModelSelection>>>(() => ({}));

/**
 * The model a queued Send of a new thread was shown with, when nobody picked it. It stays shown,
 * and goes out, also when what its default goes by is only read meanwhile, as after a sign-in.
 */
export const useHeldModel = (draftId: DraftId | null) =>
  useHeldModelStore((held) => (draftId === null ? undefined : held[composerTargetKey(draftId)]));

function holdModel(target: ComposerThreadTarget, model: ModelSelection | undefined) {
  const key = composerTargetKey(target);
  const { [key]: before, ...rest } = useHeldModelStore.getState();
  if (before !== model)
    useHeldModelStore.setState(model === undefined ? rest : { ...rest, [key]: model }, true);
}

/**
 * Watches a Send queued while its machine gets ready (a wake, its LibraOS models): ready only when
 * the draft, its models (`sendsTo`, which falls back when a provider comes back unavailable) and a
 * new thread's place and Run on choice are as at Send. A move or a new Run on choice calls `moved`
 * at once, as in Run on (core#2082).
 */
export function watchQueuedSend(
  target: ComposerThreadTarget,
  selections: ModelSelections,
  sendsTo: SendsTo,
  moved: () => void,
): () => QueuedSendEnd {
  const place = placeOf(target);
  const models = modelsKey(sendsTo());
  const sent = queuedDraftSend(target, selections, sendsTo);
  const machine = typeof target === "string" ? sent?.from : target.environmentId;
  const unpicked = unpickedDraftProject(target, selections);
  holdModel(target, sent === null || sent.picked ? undefined : sent.models[0]);
  const finishEdits = watchComposerSendEdits(target);
  let chosen = appAtomRegistry.get(selections);
  let rechosen = false;
  const stopWatchingChoice = appAtomRegistry.subscribe(selections, (next) => {
    rechosen ||= !Equal.equals(chosen, next);
    chosen = next;
  });
  const watchPlace = () => {
    if (placeOf(target) === place) return;
    stopWatchingPlace();
    moved();
  };
  const stopWatchingDraft = useComposerDraftStore.subscribe(watchPlace);
  const stopWatchingRunOn = useRunOnStore.subscribe(watchPlace);
  const stopWatchingPlace = () => {
    stopWatchingDraft();
    stopWatchingRunOn();
  };
  return () => {
    holdModel(target, undefined);
    stopWatchingPlace();
    stopWatchingChoice();
    if (finishEdits() !== "ready" || rechosen || placeOf(target) !== place) return "edited";
    // Another account signed in after LibraOS Engine was asked, while the composer wasn't ready.
    if (machine !== undefined && mayBeAnothers(machine)) return "edited";
    const goesTo = sendsTo();
    const now = modelsKey(goesTo);
    // Back on a gateway, the composer shows the same models as that gateway has them.
    const there = sent === null ? null : readModelsThere(sent.from, sent);
    if (there !== null && "missing" in there) return there;
    if (machine !== undefined && modelsLoad(machine, goesTo)) return "unavailable";
    if (now === models || (there !== null && now === modelsKey(there.models))) return "ready";
    if (unpicked === null || !listsOwnGateway(unpicked.environmentId)) return "unavailable";
    const own = ownGatewayDefault(unpicked);
    return own !== null && now === modelsKey([own]) ? "ready" : "own-gateway";
  };
}

/** By composer target: the check of a Send waiting for its machine to wake. */
const watching = new Map<string, () => QueuedSendEnd>();

/**
 * Send in a chat whose workspace is saved, or may be another account's (core#2181): the draft stays
 * in the composer, shown as queued, while LibraOS Engine is asked and the workspace wakes. One that
 * may not go out, or a failed wake, leaves it there, with the reason on the banner. `saved` is null
 * when there is nothing to wake. False when there is nothing to send.
 */
export function queueSend(
  target: ComposerThreadTarget,
  selections: ModelSelections,
  sendsTo: SendsTo,
  environmentId: EnvironmentId,
  saved: CloudMachine | null,
): boolean {
  const draft = useComposerDraftStore.getState().getComposerDraft(target);
  if (!composerDraftHasUserContent(draft)) return false;
  const key = composerTargetKey(target);
  dropQueuedSend(key);
  const finishWatching = watchQueuedSend(target, selections, sendsTo, () => dropQueuedSend(key));
  watching.set(key, finishWatching);
  setKeyed("queued", key, { environmentId, back: false });
  const unpicked = unpickedDraftProject(target, selections);
  const sent = queuedDraftSend(target, selections, sendsTo);
  const mayGo = async () => {
    // Whose it is comes first: another account's workspace is neither woken nor asked for models.
    if (!(await maySendTo(environmentId))) return false;
    if (saved !== null && (await wakeCloudMachine(saved)) !== null) return false;
    // Its server lists the default's agent as unavailable while it loads it on startup.
    if (unpicked !== null && ownDefaultLoads(unpicked)) await waitForOwnGateway(unpicked);
    if (sent !== null && listsOwnGateway(sent.from)) await waitForModelsThere(sent.from, sent);
    // Those can take minutes, and another account can be signed in by then.
    return maySendTo(environmentId);
  };
  void mayGo().then((ready) => {
    if (watching.get(key) !== finishWatching) return;
    if (ready) setKeyed("queued", key, { environmentId, back: true });
    else dropQueuedSend(key);
  });
  return true;
}

/**
 * A dictated Send, which goes out after its chat was left (core#2181): held for whose workspace it
 * is as any other, and not sent when its draft changed meanwhile. The draft keeps the text.
 */
export const dictatedSend =
  <Args extends ReadonlyArray<unknown>>(
    target: ComposerThreadTarget,
    environmentId: EnvironmentId,
    send: (...args: Args) => unknown,
  ) =>
  (...args: Args): void => {
    if (!isInDoubt(environmentId)) return void send(...args);
    const finishEdits = watchComposerSendEdits(target);
    sendOnceKnown(
      environmentId,
      () => send(...args),
      () => finishEdits() === "ready",
    );
  };

export function dropQueuedSend(key: string) {
  watching.get(key)?.();
  watching.delete(key);
  setKeyed("queued", key, null);
}

/**
 * The machine is back and the composer can send: ready when the draft is as it was at Send, still
 * on the machine and project it was sent on, and goes to the models it was sent to.
 */
export function finishQueuedSend(key: string): QueuedSendEnd {
  const finishWatching = watching.get(key);
  watching.delete(key);
  setKeyed("queued", key, null);
  return finishWatching?.() ?? "edited";
}

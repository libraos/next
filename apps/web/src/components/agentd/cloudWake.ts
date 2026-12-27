import { executeAtomQuery, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { AgentdWorkspaceState } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as Equal from "effect/Equal";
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
import { watchComposerSendEdits } from "../chat/preparingComposerImages";
import { isInDoubt, mayBeAnothers, maySendTo, sendOnceKnown, useKeptApart } from "./cloudAccounts";
import {
  draftPlace,
  modelsKey,
  useRunOnStore,
  waitForEnvironment,
  wakeCloudWorkspace,
} from "./cloudRun";
import { modelsLoad, readModelsThere, waitForModelsThere } from "./companyModel";
import {
  listsOwnGateway,
  ownDefaultLoads,
  ownGatewayDefault,
  pickedModel,
  waitForOwnGateway,
} from "./ownGatewayDefault";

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
  /** By machine: a wake under way (`error` null), or why the last one failed. */
  readonly wakes: Readonly<Record<string, { readonly error: string | null }>>;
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
 * Wakes the workspace with Run on → Cloud's own wake, then waits for its machine to answer again.
 * Resolves null once it does, else with the reason, which the gateway gives for a refused wake.
 */
export function wakeCloudMachine(machine: CloudMachine): Promise<string | null> {
  const { engine, environmentId, name } = machine;
  const under = wakes.get(environmentId);
  if (under !== undefined) return under;
  setKeyed("wakes", environmentId, { error: null });
  const run = (async () => {
    try {
      await wakeCloudWorkspace(engine, name);
      await reconnect(environmentId);
      if (!(await waitForEnvironment(environmentId)))
        throw new Error(
          m(
            msg`Your cloud workspace woke, but ${{ machine: readEnvironment(environmentId)?.label ?? name }} didn’t answer. Wake it again, or connect it again from Machines.`,
          ),
        );
      setKeyed("wakes", environmentId, null);
      return null;
    } catch (cause) {
      const error = cause instanceof Error ? cause.message : m(msg("An error occurred."));
      setKeyed("wakes", environmentId, { error });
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
 * Retry now on a Cloud workspace's machine: woken when the gateway has it saved, asked again, as
 * the list read when the machine went offline can predate the save.
 */
export async function wakeIfSaved(machine: CloudMachine): Promise<void> {
  const listed = await executeAtomQuery(
    appAtomRegistry,
    agentdEnvironment.workspaces({ environmentId: machine.engine, input: {} }),
    { reportFailure: false, refresh: true },
  );
  const state =
    listed._tag === "Success" && listed.value.state === "listed"
      ? listed.value.workspaces.find((each) => each.name === machine.name)?.state
      : undefined;
  if (state !== undefined && SAVED.has(state)) await wakeCloudMachine(machine);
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

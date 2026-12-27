import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { msg, T, useGT } from "gt-react";
import { CircleAlertIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { create } from "zustand";

import { m } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  type ComposerThreadDraftState,
  type ComposerThreadTarget,
  composerDraftHasUserContent,
  composerTargetKey,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { agentdEnvironment } from "../../lib/agentdState";
import { hasExplicitComposerModelSelection } from "../../lib/chatThreadActions";
import {
  readEnvironment,
  readEnvironmentProviders,
  useEnvironment,
} from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { environmentShell } from "../../state/shell";
import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import {
  hasLibraosGateway,
  hasWorkspaceGateway,
  runsAThread,
  withCloudGateway,
  withGatewayInstances,
} from "./cloudGateway.logic";
import { maySendTo } from "./cloudAccounts";
import { cloudMachinesAtom } from "./cloudMachines";
import { modelsKey } from "./cloudRun";
import {
  type ModelSelections,
  queuedDraftSend,
  type QueuedSendEnd,
  reconnect,
  type SendsTo,
  unpickedDraftProject,
  watchQueuedSend,
} from "./cloudWake";
import { type CloudWorkspaceMachine, useCloudWorkspaceMachine } from "./cloudWorkers";
import { isCompanyWorkspace, readModelsThere, waitForModelsThere } from "./companyModel";
import {
  listsOwnGateway,
  ownGatewayModelsLate,
  renewOwnGatewayKey,
  waitForOwnGateway,
} from "./ownGatewayDefault";
import { workspaceConnectCommands } from "./workspaceConnect";

type GatewayMachine = CloudWorkspaceMachine;

interface CloudGatewayState {
  /** By machine: its key under way (`error` null), or why the last try failed. */
  readonly provisions: Readonly<
    Record<string, { readonly error: string | null; readonly signInNeeded?: boolean }>
  >;
  /** By composer target: a Send waiting for its machine's LibraOS models; `ready` once there. */
  readonly queued: Readonly<
    Record<
      string,
      {
        readonly environmentId: EnvironmentId;
        readonly ready: boolean;
        /** The workspace turned out to be on a gateway of its own, which may have the same models. */
        readonly same?: true;
      }
    >
  >;
  /**
   * By composer target: a Send that went back to the message box because its workspace is on its
   * own gateway (core#2138). It says so until another pick than `picked`, a new Send or Dismiss.
   */
  readonly returned: Readonly<
    Record<
      string,
      {
        readonly environmentId: EnvironmentId;
        readonly picked: string;
        /** Names the models that the company gateway doesn't have (core#2179). */
        readonly missing: string | null;
        readonly dismissed: boolean;
      }
    >
  >;
}

export const useCloudGatewayStore = create<CloudGatewayState>(() => ({
  provisions: {},
  queued: {},
  returned: {},
}));

function setKeyed<K extends keyof CloudGatewayState>(
  key: K,
  id: string,
  value: CloudGatewayState[K][string] | null,
) {
  useCloudGatewayStore.setState((state) => {
    const { [id]: _previous, ...rest } = state[key];
    return {
      [key]: value === null ? rest : { ...rest, [id]: value },
    } as Partial<CloudGatewayState>;
  });
}

/** What the person picked for the draft to run on; the same for any default it shows. */
function pickKey(
  draft: ComposerThreadDraftState | null,
  choice: ReadonlyArray<ModelSelection> | null,
): string {
  const picked =
    draft?.activeProvider && hasExplicitComposerModelSelection(draft)
      ? draft.modelSelectionByProvider[draft.activeProvider]
      : undefined;
  return JSON.stringify([picked && modelsKey([picked]), choice && modelsKey(choice)]);
}

/** The Send stays in the message box, and the composer says the workspace is on its own gateway. */
export function returnSend(
  target: ComposerThreadTarget,
  environmentId: EnvironmentId,
  selections: ModelSelections,
  missing: string | null = null,
) {
  setKeyed("returned", composerTargetKey(target), {
    environmentId,
    picked: pickKey(
      useComposerDraftStore.getState().getComposerDraft(target),
      appAtomRegistry.get(selections),
    ),
    missing,
    dismissed: false,
  });
}

const AGENTS_WAIT_MS = 90_000;

/** Resolves true once the machine lists the gateway's agents, false when it doesn't in time. */
function waitForGatewayAgents(
  environmentId: EnvironmentId,
  listed: typeof hasLibraosGateway = hasLibraosGateway,
): Promise<boolean> {
  const there = () => listed(readEnvironmentProviders(environmentId) ?? []);
  if (there()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const settle = (value: boolean) => {
      stop();
      window.clearTimeout(timer);
      resolve(value);
    };
    const timer = window.setTimeout(() => settle(false), AGENTS_WAIT_MS);
    const stop = appAtomRegistry.subscribe(
      environmentPresentations.providersByEnvironmentAtom,
      () => {
        if (there()) settle(true);
      },
    );
  });
}

interface Refusal {
  readonly error: string;
  readonly signInNeeded?: boolean;
  /** The workspace is on the person's own gateway: LibraOS models never come. */
  readonly ownGateway?: boolean;
}

/** Asks for the key, then waits for the models: null once they are there, else why not. */
async function giveGateway(machine: GatewayMachine): Promise<Refusal | null> {
  const { engine, environmentId, name } = machine;
  const answer = await workspaceConnectCommands(engine, name).machine("gateway");
  if (answer?.kind === "error")
    return answer.error.code === "sign_in_needed"
      ? { error: answer.error.message, signInNeeded: true }
      : { error: answer.error.message };
  if (answer?.kind !== "gateway")
    return { error: m(msg("LibraOS Engine didn’t finish the command.")) };
  const label = readEnvironment(environmentId)?.label ?? name;
  if (answer.gateway === "refused")
    return {
      error: m(
        msg`LibraOS didn’t give ${{ machine: label }} a key for its models. Retry, or choose another model.`,
      ),
    };
  if (answer.gateway === "old_server")
    return {
      error: m(
        msg`${{ machine: label }} runs a LibraOS Next too old to take a LibraOS key. Connect it again from Machines to update it.`,
      ),
    };
  if (answer.gateway === "workspace") {
    if (answer.restarted === true) await reconnect(environmentId);
    await renewOwnGatewayKey(environmentId);
    // LibraOS models never run there: a Send waiting for them goes back to the message box.
    if (await waitForGatewayAgents(environmentId, hasWorkspaceGateway))
      return {
        error: m(
          msg`${{ machine: label }} uses your own gateway, so LibraOS models don’t run there. Choose one of that gateway’s models.`,
        ),
        ownGateway: true,
      };
    return { error: ownGatewayModelsLate(label), ownGateway: true };
  }
  // Its server started again with the agents: reach it now rather than at the next retry.
  if (answer.gateway === "given") await reconnect(environmentId);
  if (await waitForGatewayAgents(environmentId)) return null;
  return {
    error: m(
      msg`${{ machine: label }} has its LibraOS key, but its LibraOS models haven’t appeared yet. Retry in a moment.`,
    ),
  };
}

const provisions = new Map<EnvironmentId, Promise<Refusal | null>>();

/**
 * Gives the workspace's server its LibraOS key through LibraOS Engine, with the sign-in this
 * computer kept, then waits for its LibraOS models. Resolves null once they are there, else with
 * the reason. One at a time per machine; the server makes no second key for one that has one.
 */
function provisionGateway(machine: GatewayMachine): Promise<Refusal | null> {
  const { environmentId } = machine;
  const under = provisions.get(environmentId);
  if (under !== undefined) return under;
  setKeyed("provisions", environmentId, { error: null });
  const run = giveGateway(machine)
    .catch((cause: unknown): Refusal => ({
      error: cause instanceof Error ? cause.message : m(msg("An error occurred.")),
    }))
    .then((refusal) => {
      setKeyed("provisions", environmentId, refusal);
      return refusal;
    })
    .finally(() => provisions.delete(environmentId));
  provisions.set(environmentId, run);
  return run;
}

/**
 * The providers a composer on `environmentId` offers: a Cloud workspace that lacks the LibraOS
 * Gateway offers this computer's Gateway agents too, which a Send gets it first (core#2078).
 */
export function useCloudGatewayProviders(
  environmentId: EnvironmentId | undefined,
  own: ReadonlyArray<ServerProvider>,
  providersByEnvironment: ReadonlyMap<string, ReadonlyArray<ServerProvider>>,
) {
  const machine = useCloudWorkspaceMachine(environmentId ?? null);
  return withCloudGateway(
    own,
    machine === null ? undefined : providersByEnvironment.get(machine.engine),
  );
}

/**
 * The settings a composer on `environmentId` reads: on a Cloud workspace, this computer's own
 * LibraOS Gateway instances are configured too, so the agents it borrows are enabled there.
 */
export function useCloudGatewaySettings<S extends Pick<ServerSettings, "providerInstances">>(
  environmentId: EnvironmentId,
  settings: S,
): S {
  const machine = useCloudWorkspaceMachine(environmentId);
  const here = useAtomValue(
    serverEnvironment.settingsValueAtom(machine?.engine ?? environmentId),
    (read) => read?.providerInstances,
  );
  return machine === null || here === undefined ? settings : withGatewayInstances(settings, here);
}

/** By composer target: the check of a Send waiting for its machine's LibraOS models. */
const watching = new Map<string, () => QueuedSendEnd>();

function dropQueuedSend(key: string) {
  watching.get(key)?.();
  watching.delete(key);
  setKeyed("queued", key, null);
}

/**
 * The models are there and the composer can send: ready when the draft is as it was at Send, still
 * on the machine and project it was sent on, and goes to the models it was sent to.
 */
function finishQueuedSend(key: string): QueuedSendEnd {
  const finishWatching = watching.get(key);
  watching.delete(key);
  setKeyed("queued", key, null);
  return finishWatching?.() ?? "edited";
}

/** Send with a LibraOS model the workspace lacks: the draft stays, queued, while it gets them. */
function queueSendForGateway(
  target: ComposerThreadTarget,
  selections: ModelSelections,
  sendsTo: SendsTo,
  machine: GatewayMachine,
): boolean {
  const draft = useComposerDraftStore.getState().getComposerDraft(target);
  if (!composerDraftHasUserContent(draft)) return false;
  const key = composerTargetKey(target);
  dropQueuedSend(key);
  const finishWatching = watchQueuedSend(target, selections, sendsTo, () => dropQueuedSend(key));
  watching.set(key, finishWatching);
  const { environmentId } = machine;
  setKeyed("queued", key, { environmentId, ready: false });
  const unpicked = unpickedDraftProject(target, selections);
  const sent = queuedDraftSend(target, selections, sendsTo);
  void provisionGateway(machine).then(async (refusal) => {
    const waits = () => watching.get(key) === finishWatching;
    if (!waits()) return;
    const goOut = async () => {
      // Another account can be signed in by now (core#2181).
      const may = await maySendTo(environmentId);
      if (!waits()) return;
      if (may) setKeyed("queued", key, { environmentId, ready: true });
      else dropQueuedSend(key);
    };
    if (refusal === null) return goOut();
    let missing: string | null = null;
    // The workspace's own gateway can have the same models (core#2179).
    if (sent !== null && listsOwnGateway(environmentId)) {
      if (sent.picked || isCompanyWorkspace(environmentId))
        setKeyed("queued", key, { environmentId, ready: false, same: true });
      await waitForModelsThere(environmentId, sent);
      if (!waits()) return;
      const there = readModelsThere(environmentId, sent);
      if (there !== null && "models" in there) return goOut();
      missing = there?.missing ?? null;
    }
    // With no model picked, the workspace's own gateway has its default for the Send (core#2138).
    if (unpicked !== null && missing === null && listsOwnGateway(environmentId)) {
      const ready = await waitForOwnGateway(unpicked);
      if (!waits()) return;
      if (ready) return goOut();
    }
    dropQueuedSend(key);
    if (refusal.ownGateway === true || listsOwnGateway(environmentId))
      returnSend(target, environmentId, selections, missing);
  });
  return true;
}

/**
 * A composer on a Cloud workspace with one of this computer's LibraOS models chosen that the
 * workspace lacks: Send gets the workspace its key, then goes out with that model, never another.
 * `selectedInstanceId` is the composer's model's provider now; `ready`, that it can send;
 * `lacking`, that the workspace is on its own gateway and never gets a chosen model's provider.
 */
export function useGatewayOnSend(input: {
  readonly environmentId: EnvironmentId | null;
  readonly label: string | null;
  readonly borrowed: ReadonlySet<string>;
  readonly selectedInstanceId: string | null;
  readonly lacking: "libraos" | "other" | null;
  /** Names the chosen models that the company gateway doesn't have. */
  readonly missing: string | null;
  readonly draftTarget: ComposerThreadTarget;
  readonly selections: ModelSelections;
  readonly sendsTo: SendsTo;
  readonly ready: boolean;
  readonly send: () => void;
  readonly changed: (end: Exclude<QueuedSendEnd, "ready">) => void;
}): {
  readonly intercept: (selection: ModelSelection | null) => boolean;
  readonly bannerItem: ComposerBannerStackItem | null;
  /** The person was told why the chosen model can't run there, so no other banner says it again. */
  readonly explained: boolean;
} {
  const { borrowed, lacking, missing, draftTarget, selections, sendsTo, ready, send, changed } =
    input;
  const gt = useGT();
  const navigate = useNavigate();
  const machine = useCloudWorkspaceMachine(input.environmentId);
  const key = composerTargetKey(draftTarget);
  const queued = useCloudGatewayStore((state) => state.queued[key]);
  const provision = useCloudGatewayStore((state) =>
    machine === null ? undefined : state.provisions[machine.environmentId],
  );
  const pending = input.selectedInstanceId !== null && borrowed.has(input.selectedInstanceId);
  const back = queued?.ready === true;
  const choice = useAtomValue(selections);
  const lastReturned = useCloudGatewayStore((state) => state.returned[key]);
  const picked = useComposerDraftStore((state) =>
    lastReturned === undefined ? null : pickKey(state.getComposerDraft(draftTarget), choice),
  );
  const returned =
    lastReturned?.environmentId === input.environmentId && lastReturned?.picked === picked
      ? lastReturned
      : undefined;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends the queued draft once its machine lists the LibraOS models and the composer can send
  useEffect(() => {
    if (!back || !ready || pending) return;
    const end = finishQueuedSend(key);
    if (end === "ready") send();
    else changed(end);
  }, [back, changed, key, pending, ready, send]);

  const intercept = (selection: ModelSelection | null) => {
    if (queued !== undefined) return true;
    if (lastReturned !== undefined) setKeyed("returned", key, null);
    if (lacking !== null || missing !== null) {
      changed(
        missing !== null ? { missing } : lacking === "libraos" ? "own-gateway" : "unavailable",
      );
      return true;
    }
    if (machine === null || selection === null || !borrowed.has(selection.instanceId)) return false;
    return queueSendForGateway(draftTarget, selections, sendsTo, machine);
  };
  const explained = returned !== undefined;
  // While LibraOS models are still offered there, the last try's own banner says what is missing.
  if (returned !== undefined && queued === undefined && !pending) {
    const machineName = input.label ?? machine?.name ?? gt`this machine`;
    return {
      intercept,
      explained,
      bannerItem: returned.dismissed
        ? null
        : {
            id: "own-gateway-returned",
            variant: "warning",
            icon: <CircleAlertIcon className="size-4" aria-hidden="true" />,
            ...(returned.missing === null
              ? {
                  title: gt`LibraOS models don’t run on ${{ machine: machineName }}`,
                  description: gt`${{ machine: machineName }} uses your own gateway, so your message wasn’t sent. Choose one of that gateway’s models, then send again.`,
                }
              : {
                  title: gt`Your company gateway doesn’t have ${{ models: returned.missing }}`,
                  description: gt`Your message wasn’t sent. Choose another model, then send again.`,
                }),
            dismissLabel: gt`Dismiss`,
            onDismiss: () => setKeyed("returned", key, { ...returned, dismissed: true }),
          },
    };
  }
  if (machine === null || (queued === undefined && !pending) || provision === undefined)
    return { intercept, explained, bannerItem: null };
  const id = `cloud-gateway:${machine.environmentId}`;
  const label = input.label ?? machine.name;
  if (provision.error === null || queued !== undefined)
    return {
      intercept,
      explained,
      bannerItem: {
        id,
        variant: "info",
        icon: <Spinner size="xs" aria-hidden="true" />,
        title: (
          <span aria-live="polite">
            {provision.error === null
              ? gt`Getting LibraOS models ready on ${{ machine: label }}…`
              : gt`Waiting for your own gateway’s models…`}
          </span>
        ),
        description:
          provision.error !== null && queued?.same !== true
            ? gt`Your message is queued and sends with your gateway’s default model once it is there.`
            : queued !== undefined
              ? gt`Your message is queued and sends with the model you chose once they are there.`
              : gt`Your cloud workspace gets its own LibraOS key, revoked when you disconnect it.`,
        ...(queued !== undefined
          ? {
              actions: (
                <Button
                  size="xs"
                  variant="ghost"
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => dropQueuedSend(key)}
                >
                  <T>Cancel</T>
                </Button>
              ),
            }
          : {}),
      },
    };
  return {
    intercept,
    explained,
    bannerItem: {
      id,
      variant: "error",
      icon: <CircleAlertIcon className="size-4" aria-hidden="true" />,
      title: gt`Couldn’t get LibraOS models on ${{ machine: label }}`,
      description: provision.error,
      actions: provision.signInNeeded ? (
        <Button
          size="xs"
          variant="outline"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => void navigate({ to: "/machines", hash: "agentd-workspaces" })}
        >
          <T>Open Machines</T>
        </Button>
      ) : (
        <Button
          size="xs"
          variant="outline"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => void provisionGateway(machine)}
        >
          <T>Retry</T>
        </Button>
      ),
      dismissLabel: gt`Dismiss`,
      onDismiss: () => {
        setKeyed("provisions", machine.environmentId, null);
        setKeyed("returned", key, null);
      },
    },
  };
}

/**
 * Each Cloud workspace's machine reached here (connected, woken, or back after the relay dropped)
 * whose server lacks the LibraOS Gateway gets its key, once per connection. One running a thread
 * is left as it is, since its server starts again: a Send with a LibraOS model gets it the key.
 */
export function CloudGatewayKeeper({ engine }: { readonly engine: EnvironmentId }) {
  const allowed = useAtomValue(agentdEnvironment.workspaceMachine.permissionAtom(engine));
  const machines = useAtomValue(cloudMachinesAtom);
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const providersByEnvironment = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const asked = useRef(new Set<EnvironmentId>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks LibraOS Engine once per connection for the key of a reached workspace that lacks the Gateway
  useEffect(() => {
    if (!allowed) return;
    for (const [environmentId, machine] of machines) {
      if (environmentId === engine) continue;
      const presentation = presentations.get(environmentId);
      if (presentation?.connection.phase !== "connected" || !presentation.serverConfig) {
        asked.current.delete(environmentId);
        continue;
      }
      const providers = providersByEnvironment.get(environmentId) ?? [];
      if (asked.current.has(environmentId) || providers.length === 0) continue;
      if (hasLibraosGateway(providers) || hasWorkspaceGateway(providers)) continue;
      asked.current.add(environmentId);
      const shell = appAtomRegistry.get(environmentShell.stateValueAtom(environmentId));
      if (runsAThread(Option.getOrNull(shell.snapshot)?.threads ?? [])) continue;
      void provisionGateway({ engine, environmentId, name: machine.workspace });
    }
  });
  return null;
}

/**
 * On a Cloud workspace, the model picker's note for a provider that isn't signed in says the
 * workspace needs the sign-in: a subscription signs in on each machine. Null on any other machine.
 */
export function useCloudSignInNotes(environmentId: EnvironmentId | null) {
  const gt = useGT();
  const machine = useCloudWorkspaceMachine(environmentId);
  const label = useEnvironment(machine?.environmentId ?? null)?.label ?? machine?.name;
  if (machine === null || label === undefined) return null;
  return (entry: { readonly displayName: string; readonly snapshot: ServerProvider }) =>
    entry.snapshot.auth.status === "unauthenticated"
      ? {
          note: gt`${{ provider: entry.displayName }} isn’t signed in on ${{ machine: label }}, your cloud workspace. A subscription signs in on each machine, so sign in there too, or choose a LibraOS model.`,
          action: gt`Sign in on ${{ machine: label }}`,
        }
      : null;
}

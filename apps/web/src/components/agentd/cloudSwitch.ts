import { useAtomValue } from "@effect/atom-react";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  threadAwaitsAdoption,
  threadCanStartHandoff,
} from "@t3tools/client-runtime/state/peerLinks";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type {
  EnvironmentId,
  ModelSelection,
  ProviderInstanceId,
  ScopedThreadRef,
  ServerProvider,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";
import { create } from "zustand";

import { m } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { agentdEnvironment } from "../../lib/agentdState";
import { readProject, readThreadShell, useThreadShell } from "../../state/entities";
import {
  readEnvironment,
  readEnvironmentProviders,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { canMoveThreadsAtom, threadHandoffEnvironment } from "../../state/threadHandoff";
import { registerThreadOverlay } from "../chat/threadOverlayRetention";
import {
  type CloudRunProgress,
  cloudRunDeps,
  companyWorkspaces,
  recordAgreement,
  remoteUrlOf,
  termsStand,
  workspaceLastUsed,
  writeCloudAccount,
} from "./cloudRun";
import { type CloudWorkspaces, ensureRunOnTarget, type UsedWorkspace } from "./cloudRun.logic";
import {
  type CloudModelPlan,
  cloudModelPlan,
  type CloudModels,
  companyModelsRead,
  ownAccountName,
  ownAccountProvider,
} from "./cloudSwitch.logic";
import {
  companyCloudProblem,
  readCompanyCloud,
  settleCompanyCloud,
  useCompanyCloud,
} from "./companyCloud";
import type { CompanyCloud } from "./companyCloud.logic";
import { listsOwnGateway, ownGatewayModelsLate } from "./ownGatewayDefault";

// Continue in Cloud (core#2172): a chat of this computer goes on in the person's cloud workspace.
// The steps are Run on → Cloud's, then a link between the two machines and the thread's own move.

export type CloudSwitchPhase =
  | { readonly kind: "confirm" }
  | {
      readonly kind: "running";
      readonly step: Exclude<CloudRunProgress["step"], "agreement" | "send"> | "link" | "move";
      readonly userCode?: string;
    }
  /** Waits for the person to accept LibraOS Engine's agreement. */
  | { readonly kind: "agreement" }
  /** Another agent or model than the confirmation showed: the person decides. */
  | { readonly kind: "model"; readonly plan: CloudModelPlan }
  /** Waits for the person to sign the workspace in to their own account. */
  | {
      readonly kind: "signIn";
      readonly environmentId: EnvironmentId;
      readonly instanceId: ProviderInstanceId;
      readonly account: "Claude" | "ChatGPT";
    }
  | { readonly kind: "failed"; readonly error: string };

/** What the person chose in the confirmation. */
export interface CloudSwitchChoice {
  readonly models: CloudModels;
  /** One of the workspace's models, when the chat's isn't there. */
  readonly picked: ModelSelection | null;
  /** The agent the confirmation said the chat goes on in; null when it named none. */
  readonly agent: string | null;
}

interface CloudSwitch {
  readonly threadRef: ScopedThreadRef;
  readonly phase: CloudSwitchPhase;
  readonly choice: CloudSwitchChoice;
}

const DEFAULT_CHOICE: CloudSwitchChoice = { models: "company", picked: null, agent: null };

export const useCloudSwitchStore = create<{ readonly open: CloudSwitch | null }>(() => ({
  open: null,
}));

/** The steps under way: replaced or cleared, they touch nothing more. */
interface Run {
  /** Lets the steps go on once the person answered what they wait for. */
  answer: ((model: ModelSelection | null) => void) | null;
}
let running: Run | null = null;

export function openCloudSwitch(threadRef: ScopedThreadRef) {
  if (isMoving()) return;
  running = null;
  useCloudSwitchStore.setState({
    open: { threadRef, phase: { kind: "confirm" }, choice: DEFAULT_CHOICE },
  });
}

const isMoving = () => {
  const phase = useCloudSwitchStore.getState().open?.phase;
  return phase?.kind === "running" && phase.step === "move";
};

/** Cancels the steps and leaves the chat as it was; false once the move itself has started. */
export function cancelCloudSwitch(): boolean {
  if (isMoving()) return false;
  running = null;
  useCloudSwitchStore.setState({ open: null });
  return true;
}

registerThreadOverlay((shown) => {
  const open = useCloudSwitchStore.getState().open;
  if (open && !shown(scopedThreadKey(open.threadRef))) cancelCloudSwitch();
});

function setPhase(phase: CloudSwitchPhase) {
  useCloudSwitchStore.setState(({ open }) => ({ open: open && { ...open, phase } }));
}

/** The thread can go on in Cloud: one of this computer's, for an account on its company gateway. */
function canSwitch(input: {
  readonly engine: EnvironmentId | null;
  readonly threadRef: ScopedThreadRef | null;
  readonly company: CompanyCloud;
  readonly canMove: boolean;
  readonly shell: EnvironmentThreadShell | null;
}): boolean {
  const { engine, threadRef, company, canMove, shell } = input;
  return (
    engine !== null &&
    threadRef?.environmentId === engine &&
    company.state !== "none" &&
    canMove &&
    shell !== null &&
    shell.archivedAt === null &&
    shell.lineage.sideChat !== true &&
    shell.lineage.relationshipToParent !== "subagent" &&
    threadCanStartHandoff(shell.handoff) &&
    !threadAwaitsAdoption(shell)
  );
}

const canMoveAtom = (engine: EnvironmentId | null) =>
  canMoveThreadsAtom(engine ?? ("" as EnvironmentId));

export function useCanContinueInCloud(threadRef: ScopedThreadRef | null): boolean {
  const engine = usePrimaryEnvironmentId();
  const here = threadRef !== null && threadRef.environmentId === engine;
  const company = useCompanyCloud(here);
  const shell = useThreadShell(here ? threadRef : null);
  const canMove = useAtomValue(canMoveAtom(engine));
  return canSwitch({ engine, threadRef, company, canMove, shell });
}

/** For a menu, which reads it once as it opens. */
export function readCanContinueInCloud(threadRef: ScopedThreadRef): boolean {
  const engine = appAtomRegistry.get(primaryEnvironmentIdAtom);
  return canSwitch({
    engine,
    threadRef,
    company: readCompanyCloud(),
    canMove: appAtomRegistry.get(canMoveAtom(engine)),
    shell: readThreadShell(threadRef),
  });
}

/** The agents the workspace's gateway lets each model run in, as it last said. */
export const workspaceModelAgents = (environmentId: EnvironmentId) =>
  readEnvironment(environmentId)?.serverConfig?.settings.customGateways?.find(
    (gateway) => gateway.id === "workspace",
  )?.modelAgents;

const LISTED_WAIT_MS = 90_000;
const MODELS_WAIT_MS = 30_000;

/** Resolves true once the machine's providers satisfy `check`, false when they don't in time. */
function providersUntil(
  environmentId: EnvironmentId,
  check: (providers: ReadonlyArray<ServerProvider>) => boolean,
  timeoutMs: number | null,
  wanted: () => boolean,
): Promise<boolean> {
  const read = () => check(readEnvironmentProviders(environmentId) ?? []);
  if (read()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const settle = (value: boolean) => {
      stop();
      stopRuns();
      window.clearTimeout(timer);
      resolve(value);
    };
    const timer =
      timeoutMs === null ? undefined : window.setTimeout(() => settle(false), timeoutMs);
    const stop = appAtomRegistry.subscribe(
      environmentPresentations.providersByEnvironmentAtom,
      () => {
        if (read()) settle(true);
      },
    );
    const stopRuns = useCloudSwitchStore.subscribe(() => {
      if (!wanted()) settle(false);
    });
  });
}

const signedIn = (instanceId: ProviderInstanceId) => (providers: ReadonlyArray<ServerProvider>) =>
  providers.some(
    (provider) => provider.instanceId === instanceId && provider.auth.status === "authenticated",
  );

/** The steps were cancelled: nothing more is opened, linked or moved. */
class Cancelled extends Schema.TaggedError<Cancelled>()("Cancelled", {}) {}
const isCancelled = Schema.is(Cancelled);

/**
 * Brings the chat to Cloud, showing each step in the dialog. Everything before the move leaves it
 * as it is, and Retry finds the workspace, project and link an earlier try made. No turn starts
 * there: the person sends the next message. `opened` shows the chat where it goes on.
 */
export async function continueInCloud(
  choice: CloudSwitchChoice,
  opened: (threadRef: ScopedThreadRef) => void,
): Promise<void> {
  const open = useCloudSwitchStore.getState().open;
  if (open === null || isMoving()) return;
  const { threadRef } = open;
  const run: Run = { answer: null };
  running = run;
  const wanted = () => running === run;
  const step = (phase: CloudSwitchPhase) => {
    if (!wanted()) throw new Cancelled();
    setPhase(phase);
  };
  const progress = (
    name: Extract<CloudSwitchPhase, { kind: "running" }>["step"],
    userCode?: string,
  ) => step({ kind: "running", step: name, ...(userCode === undefined ? {} : { userCode }) });
  const ask = (phase: CloudSwitchPhase) =>
    new Promise<ModelSelection | null>((resolve) => {
      run.answer = resolve;
      step(phase);
    });
  useCloudSwitchStore.setState({ open: { ...open, choice } });
  try {
    progress("account");
    const engine = threadRef.environmentId;
    const shell = readThreadShell(threadRef);
    const project = shell === null ? null : readProject(scopeProjectRef(engine, shell.projectId));
    if (shell === null || project === null)
      throw new Error(m(msg("This chat couldn’t be read. Close this and try again.")));
    const scratch = isScratchProject(
      project,
      readEnvironment(engine)?.serverConfig?.scratchWorkspaceRoot,
    );
    if (!scratch && remoteUrlOf(project) === "")
      throw new Error(
        m(
          msg(
            "Cloud gets a project’s code through Git, and this project has no Git remote. Publish it, for example to GitHub, then try again.",
          ),
        ),
      );
    const company = await settleCompanyCloud(
      (now) => wanted() && progress(now.state === "unread" ? "account" : "company"),
      wanted,
    );
    if (!wanted()) return;
    if (company.state !== "here") throw new Error(companyCloudProblem(company));
    const { account, limits, origin } = company;
    writeCloudAccount(account, { limits });

    const deps = cloudRunDeps(engine, project, limits, null);
    const guarded =
      <A extends ReadonlyArray<unknown>, B>(effect: (...args: A) => Promise<B>) =>
      (...args: A) => {
        if (!wanted()) throw new Cancelled();
        return effect(...args);
      };
    const readWorkspaces = companyWorkspaces(deps, { origin });
    const reached: {
      current: { environmentId: EnvironmentId; projectId: typeof shell.projectId } | null;
      used: UsedWorkspace | null;
    } = { current: null, used: null };
    await ensureRunOnTarget(
      { kind: "cloud", account, company: true },
      (there: CloudWorkspaces) => workspaceLastUsed(account, there),
      {
        readWorkspaces,
        openWorkspace: guarded(deps.openWorkspace),
        wakeWorkspace: guarded(deps.wakeWorkspace),
        connectMachine: guarded(deps.connectMachine),
        ensureProject: guarded(deps.ensureProject),
        askAgreement: () => ask({ kind: "agreement" }).then(() => {}),
        checkTerms: async (place) => {
          if (!(await termsStand({ account, limits, place }, readWorkspaces, true)))
            throw new Error(
              m(
                msg(
                  "Where this chat would run, or what it may spend, changed while it waited for you.",
                ),
              ),
            );
        },
        start: (projectRef, used) => {
          reached.current = projectRef;
          reached.used = used;
        },
      },
      (name, userCode) => {
        if (name !== "agreement") progress(name, userCode);
      },
    );
    if (!wanted() || reached.current === null || reached.used === null) return;
    const { environmentId, projectId } = reached.current;
    const { used } = reached;
    writeCloudAccount(account, { used });

    const here = readEnvironmentProviders(engine)?.find(
      (provider) => provider.instanceId === shell.modelSelection.instanceId,
    );
    const plan = (models: CloudModels) =>
      cloudModelPlan({
        selection: shell.modelSelection,
        here,
        there: readEnvironmentProviders(environmentId) ?? [],
        models,
        modelAgents: workspaceModelAgents(environmentId),
      });
    progress("models");
    if (choice.models === "company") {
      const listed = () => listsOwnGateway(environmentId);
      if (!(await providersUntil(environmentId, listed, LISTED_WAIT_MS, wanted))) {
        if (!wanted()) return;
        throw new Error(
          ownGatewayModelsLate(readEnvironment(environmentId)?.label ?? environmentId),
        );
      }
      const known = (there: ReadonlyArray<ServerProvider>) => {
        const now = plan("company");
        return (now.kind === "same" && now.agent === null) || companyModelsRead(there);
      };
      await providersUntil(environmentId, known, MODELS_WAIT_MS, wanted);
    } else {
      const provider = ownAccountProvider(
        here?.driver,
        readEnvironmentProviders(environmentId) ?? [],
      );
      if (provider === undefined || !provider.enabled)
        throw new Error(
          m(
            msg(
              "Your workspace doesn’t have this agent for your own account. Choose company models instead.",
            ),
          ),
        );
      const { instanceId } = provider;
      if (!signedIn(instanceId)([provider])) {
        step({
          kind: "signIn",
          environmentId,
          instanceId,
          account: ownAccountName(provider.driver),
        });
        await providersUntil(environmentId, signedIn(instanceId), null, wanted);
        progress("models");
        await providersUntil(
          environmentId,
          (there) => there.some((each) => each.instanceId === instanceId && each.models.length > 0),
          MODELS_WAIT_MS,
          wanted,
        );
      }
    }
    if (!wanted()) return;
    const found = plan(choice.models);
    const offered = (selection: ModelSelection | null) =>
      selection !== null &&
      (readEnvironmentProviders(environmentId) ?? []).some(
        (provider) =>
          provider.instanceId === selection.instanceId &&
          provider.models.some((model) => model.slug === selection.model),
      );
    let modelSelection: ModelSelection | null = null;
    if (found.kind === "same") {
      if (found.agent === null || found.agent === choice.agent)
        modelSelection = found.choice.selection;
    } else if (offered(choice.picked)) modelSelection = choice.picked;
    else if (found.choices.length === 0)
      throw new Error(m(msg("Your workspace offers no models yet. Try again in a moment.")));
    modelSelection ??= await ask({ kind: "model", plan: found });
    if (modelSelection === null) return;

    progress("link");
    const linked = await runAtomCommand(
      appAtomRegistry,
      agentdEnvironment.workspaceMachine,
      { environmentId: engine, input: { name: used.name, action: "link" } },
      { reportFailure: false },
    );
    if (linked._tag === "Failure" || linked.value.kind !== "linked")
      throw new Error(
        linked._tag === "Success" && linked.value.kind === "error"
          ? linked.value.error.message
          : m(msg("LibraOS Engine didn’t finish the command.")),
      );

    // From here the server owns the move, and the chat stays here if it fails.
    progress("move");
    const moved = await runAtomCommand(
      appAtomRegistry,
      threadHandoffEnvironment.start,
      {
        environmentId: engine,
        input: {
          threadId: threadRef.threadId,
          environmentId,
          ...(scratch ? {} : { projectId }),
          quiet: { modelSelection },
        },
      },
      { reportFailure: false },
    );
    if (moved._tag === "Failure") {
      const error = squashAtomCommandFailure(moved);
      throw new Error(thrownErrorMessage(error, m) ?? m(msg("An error occurred.")));
    }
    running = null;
    useCloudSwitchStore.setState({ open: null });
    // Still waiting for the running turn: the chat's own notice says so, and follows it there.
    if (moved.value.state === "departed")
      opened(scopeThreadRef(moved.value.environmentId, moved.value.threadId));
  } catch (cause) {
    if (!wanted() || isCancelled(cause)) return;
    running = null;
    setPhase({
      kind: "failed",
      error: cause instanceof Error ? cause.message : m(msg("An error occurred.")),
    });
  }
}

/** The person's answer to another agent or model than the confirmation showed. */
export const chooseCloudModel = (selection: ModelSelection) => running?.answer?.(selection);

/** The person's click on the agreement they were shown; false when it wasn't recorded. */
export async function acceptSwitchAgreement(engine: EnvironmentId, sha256: string) {
  const waiting = running;
  if (!(await recordAgreement(engine, sha256))) return false;
  if (running === waiting) waiting?.answer?.(null);
  return true;
}

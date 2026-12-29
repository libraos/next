import { useAtomValue } from "@effect/atom-react";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { AgentdWorkspaceError } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ThreadHandoffError } from "@t3tools/contracts/peerLink";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ThreadHandoffQueuedMessage } from "@t3tools/contracts/rpc";
import type { ServerProvider } from "@t3tools/contracts/server";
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
import { environmentThreadShells } from "../../state/threads";
import { registerThreadOverlay } from "../chat/threadOverlayRetention";
import {
  bringFolderUpToDate,
  folderStaysReason,
  readFolderOfCopy,
  settleFolderPlan,
  workspaceOfCopy,
} from "./folderSync";
import { readSignedInKey } from "./cloudAccounts";
import { CHAT_STAYS, cloudFilesUnread, readCloudFiles, settleCloudFiles } from "./cloudFiles";
import {
  type CloudRunProgress,
  cloudRunDeps,
  companyWorkspaces,
  endIfSwitched,
  recordAgreement,
  termsStand,
  workspaceLastUsed,
  writeCloudAccount,
} from "./cloudRun";
import {
  type CloudWorkspaces,
  ensureRunOnTarget,
  type GitHubSignInNeededError,
  type UsedWorkspace,
} from "./cloudRun.logic";
import {
  agreedModel,
  canContinueInCloud,
  type CloudModelPlan,
  cloudModelPlan,
  type CloudModels,
  companyModelsRead,
  ownAccountName,
  ownAccountProvider,
  ownAccountThere,
} from "./cloudSwitch.logic";
import {
  companyCloudProblem,
  companySignedIn,
  readCompanyCloud,
  settleCompanyCloud,
  useCompanyCloud,
} from "./companyCloud";
import { readModelsOffOn, useLocalModels } from "./localModels";
import { moveProblem } from "./moveProblem";
import { listsOwnGateway, ownGatewayModelsLate, renewOwnGatewayKey } from "./ownGatewayDefault";
import { keepsQueuedText, owesQueuedText, queuedTextGoesWith } from "./queuedAlong";
import { cancelGitHubSignIn, nextGitHubSignIn } from "./workspaceGitHub";

// Continue in Cloud (core#2172): a chat of this computer goes on in the person's cloud workspace.
// The steps are Run on → Cloud's, then a link between the two machines and the thread's own move.

export type CloudSwitchPhase =
  | { readonly kind: "confirm" }
  | {
      readonly kind: "running";
      /** `confirm`: the move's answer was lost, and the server finds out whether the chat arrived. */
      readonly step:
        | Exclude<
            CloudRunProgress["step"],
            "agreement" | "files" | "copyAsk" | "github" | "signIn" | "ownChoice" | "send"
          >
        | "ownModels"
        | "link"
        | "move"
        | "confirm";
      readonly userCode?: string;
    }
  /** Waits for the person to sign in to LibraOS with the team in use (core#2188). */
  | { readonly kind: "teamSignIn" }
  /** Waits for the person to accept LibraOS Engine's agreement. */
  | { readonly kind: "agreement" }
  /** Waits for the workspace's sign-in to GitHub, which the project's code needs. */
  | { readonly kind: "github"; readonly needed: GitHubSignInNeededError }
  /** Another agent or model than the confirmation showed: the person decides. */
  | { readonly kind: "model"; readonly plan: CloudModelPlan }
  /**
   * Waits for the person to sign the workspace in to their own account, or to go on with the
   * other one it is signed in to.
   */
  | {
      readonly kind: "signIn";
      readonly environmentId: EnvironmentId;
      readonly instanceId: ProviderInstanceId;
      readonly account: "Claude" | "ChatGPT";
    }
  | {
      readonly kind: "failed";
      readonly error: string;
      /** What the server said, in English, where it says more. */
      readonly detail?: string;
      /** A message came in between: a next try shows first what goes along now (core#2258). */
      readonly sentMeanwhile?: boolean;
    };

/** What the person chose in the confirmation. */
export interface CloudSwitchChoice {
  readonly models: CloudModels;
  /** One of the workspace's models, when the chat's isn't there. */
  readonly picked: ModelSelection | null;
  /** The agent the confirmation said the chat goes on in; null when it named none. */
  readonly agent: string | null;
  /** The workspace's account they chose to go on with, though this computer uses another. */
  readonly account: string | null;
  /** They saw that the chat's folder is copied, and what of it goes (core#2185). */
  readonly copyShown: boolean;
  /** The messages not sent yet that they saw, whose text goes to the message box there. */
  readonly queued: ReadonlyArray<ThreadHandoffQueuedMessage>;
}

interface CloudSwitch {
  readonly threadRef: ScopedThreadRef;
  readonly phase: CloudSwitchPhase;
  readonly choice: CloudSwitchChoice;
}

export const COMPANY_MODELS: CloudSwitchChoice = {
  models: "company",
  picked: null,
  agent: null,
  account: null,
  copyShown: false,
  queued: [],
};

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
    open: { threadRef, phase: { kind: "confirm" }, choice: COMPANY_MODELS },
  });
}

const isMoving = () => {
  const phase = useCloudSwitchStore.getState().open?.phase;
  return phase?.kind === "running" && phase.step === "move";
};

/** Cancels the steps and leaves the chat as it was; false once the move itself has started. */
export function cancelCloudSwitch(): boolean {
  if (isMoving()) return false;
  const open = useCloudSwitchStore.getState().open;
  if (open?.phase.kind === "github")
    void cancelGitHubSignIn(open.threadRef.environmentId, open.phase.needed.workspace);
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

/** Back to the confirmation, which says what goes along as it is now. */
export const confirmAgain = () => setPhase({ kind: "confirm" });

const canMoveAtom = (engine: EnvironmentId | null) =>
  canMoveThreadsAtom(engine ?? ("" as EnvironmentId));

export function useCanContinueInCloud(threadRef: ScopedThreadRef | null): boolean {
  const engine = usePrimaryEnvironmentId();
  const here = threadRef !== null && threadRef.environmentId === engine;
  const company = useCompanyCloud(here);
  const shell = useThreadShell(here ? threadRef : null);
  const canMove = useAtomValue(canMoveAtom(engine));
  const modelsOff = useLocalModels(here).offOn !== null;
  return canContinueInCloud({ engine, threadRef, company, modelsOff, canMove, shell });
}

/** For a menu, which reads it once as it opens. */
export function readCanContinueInCloud(threadRef: ScopedThreadRef): boolean {
  const engine = appAtomRegistry.get(primaryEnvironmentIdAtom);
  return canContinueInCloud({
    engine,
    threadRef,
    company: readCompanyCloud(),
    modelsOff: readModelsOffOn() !== null,
    canMove: appAtomRegistry.get(canMoveAtom(engine)),
    shell: readThreadShell(threadRef),
  });
}

/** The agents the workspace's gateway lets each model run in, as it last said. */
export const workspaceModelAgents = (environmentId: EnvironmentId) =>
  readEnvironment(environmentId)?.serverConfig?.settings.customGateways?.find(
    (gateway) => gateway.id === "workspace",
  )?.modelAgents;

const accountKey = ({ email, label, type, workspaceId }: ServerProvider["auth"]) =>
  [email?.toLowerCase(), workspaceId, email === undefined ? (label ?? type) : ""].join("\n");

/** The person goes on with the account the workspace is signed in to, as the dialog named it. */
export function goOnWithAccount(auth: ServerProvider["auth"]) {
  useCloudSwitchStore.setState(({ open }) => ({
    open: open && { ...open, choice: { ...open.choice, account: accountKey(auth) } },
  }));
}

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
      else if (read()) settle(true);
    });
  });
}

type Handoff = NonNullable<EnvironmentThreadShell["handoff"]>;
const isMoveError = Schema.is(ThreadHandoffError);
// A computer that never got the request says nothing of a move, once it is connected again.
const UNMOVED_WAIT_MS = 10_000;

/**
 * How a move whose answer was lost ended, as the chat itself comes to say: its server keeps asking
 * the workspace, also after a restart. Null when no move started, or the person closed the dialog.
 * `started`: that server said it had.
 */
function moveOutcome(
  threadRef: ScopedThreadRef,
  { earlier, started }: { readonly earlier: string | undefined; readonly started: boolean },
  wanted: () => boolean,
): Promise<Handoff | null> {
  return new Promise((resolve) => {
    let unmoved: number | undefined;
    const settle = (handoff: Handoff | null) => {
      for (const stop of stops) stop();
      window.clearTimeout(unmoved);
      resolve(handoff);
    };
    const check = () => {
      const handoff = readThreadShell(threadRef)?.handoff ?? undefined;
      const known = handoff !== undefined && handoff.handoffId !== earlier;
      if (!wanted()) settle(null);
      else if (known && handoff.state !== "departing") settle(handoff);
      else if (
        known ||
        started ||
        readEnvironment(threadRef.environmentId)?.connection.phase !== "connected"
      ) {
        window.clearTimeout(unmoved);
        unmoved = undefined;
      } else unmoved ??= window.setTimeout(() => settle(null), UNMOVED_WAIT_MS);
    };
    const stops = [
      appAtomRegistry.subscribe(environmentThreadShells.threadShellAtom(threadRef), check),
      appAtomRegistry.subscribe(environmentPresentations.presentationsAtom, check),
      useCloudSwitchStore.subscribe(check),
    ];
    check();
  });
}

/** Why this computer couldn't be linked to the workspace, in the person's language. */
function linkProblem({ code, message }: AgentdWorkspaceError): string {
  switch (code) {
    case "too_many_devices":
      return m(
        msg(
          "Your cloud workspace already has as many devices as your plan allows, so nothing was moved. Remove a device you no longer use, then try again.",
        ),
      );
    case "remote_not_in_plan":
      return m(
        msg(
          "Your LibraOS plan doesn’t include remote access, so this chat can’t move to a workspace. Ask your admin to turn it on.",
        ),
      );
    case "sign_in_needed":
      return m(
        msg("This computer isn’t signed in to LibraOS any more. Sign in again, then try again."),
      );
    case "not_found":
      return m(
        msg(
          "Your cloud workspace isn’t connected on this computer. Connect it on Machines, then try again.",
        ),
      );
    case "unreachable":
      return m(msg("Your cloud workspace didn’t answer. Try again in a moment."));
    default:
      return m(
        msg`This computer couldn’t be linked to your cloud workspace: ${{ reason: message }}`,
      );
  }
}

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
  const signedIn = readSignedInKey();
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
    const folder = shell === null ? null : scopeProjectRef(engine, shell.projectId);
    if (shell === null || folder === null || readProject(folder) === null)
      throw new Error(m(msg("This chat couldn’t be read. Close this and try again.")));
    if (readCloudFiles(folder) !== "go") progress("folder");
    const files = await settleCloudFiles(folder);
    // Read after the wait, which can have found its repository.
    const project = readProject(folder)!;
    if (files === "unread") throw new Error(cloudFilesUnread());
    if (files === "needsGit") throw new Error(m(CHAT_STAYS.needsGit));
    // A folder without a Git remote goes along as a copy, which its confirmation said (core#2185).
    const copies = files !== "go";
    if (copies) {
      const plan = await settleFolderPlan(folder, true);
      if (!wanted()) return;
      if (plan.kind === "here") throw new Error(folderStaysReason(plan.why));
      if (plan.kind === "unread") throw new Error(cloudFilesUnread());
      // Chosen while that was still being checked: they see first what would go.
      if (plan.ask !== null && !choice.copyShown) return step({ kind: "confirm" });
    }
    const settle = () =>
      settleCompanyCloud(
        (now) => wanted() && progress(now.state === "unread" ? "account" : "company"),
        wanted,
      );
    let company = await settle();
    while (wanted() && company.state === "signIn") {
      await Promise.race([ask({ kind: "teamSignIn" }), companySignedIn()]);
      if (!wanted()) return;
      endIfSwitched(signedIn);
      progress("company");
      company = await settle();
    }
    if (!wanted()) return;
    if (company.state !== "here") throw new Error(companyCloudProblem(company));
    const { account, limits, origin } = company;
    writeCloudAccount(account, { limits });

    const deps = cloudRunDeps(engine, project, limits, null, copies ? "copy" : "git");
    const guarded =
      <A extends ReadonlyArray<unknown>, B>(effect: (...args: A) => Promise<B>) =>
      (...args: A) => {
        if (!wanted()) throw new Cancelled();
        endIfSwitched(signedIn);
        return effect(...args);
      };
    const readWorkspaces = companyWorkspaces(deps, { origin });
    const reached: {
      current: { environmentId: EnvironmentId; projectId: typeof shell.projectId } | null;
      used: UsedWorkspace | null;
    } = { current: null, used: null };
    await ensureRunOnTarget(
      { kind: "cloud", account, company: true },
      (there: CloudWorkspaces) =>
        (copies ? workspaceOfCopy(folder, there) : null) ?? workspaceLastUsed(account, there),
      {
        readWorkspaces,
        openWorkspace: guarded(deps.openWorkspace),
        wakeWorkspace: guarded(deps.wakeWorkspace),
        connectMachine: guarded(deps.connectMachine),
        checkProject: deps.checkProject,
        ensureProject: guarded(async (environmentId, cloud) => {
          if (!copies) return deps.ensureProject(environmentId, cloud);
          progress("copy");
          const copy = await deps.ensureProject(environmentId, cloud);
          // What can't go now is asked about before the next message there.
          const there = readFolderOfCopy(copy);
          if (there !== null) await bringFolderUpToDate(engine, there.folderId).catch(() => {});
          return copy;
        }),
        askAgreement: () => ask({ kind: "agreement" }).then(() => {}),
        askGitHub: async (needed) => {
          await Promise.race([
            ask({ kind: "github", needed }),
            nextGitHubSignIn(engine, needed.workspace),
          ]);
          if (!wanted()) throw new Cancelled();
        },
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
    /** The one account the person confirmed, which alone the models come from. */
    let ownInstance: ProviderInstanceId | null = null;
    const plan = () => {
      const there = readEnvironmentProviders(environmentId) ?? [];
      return cloudModelPlan({
        selection: shell.modelSelection,
        here,
        there:
          ownInstance === null
            ? there
            : there.filter((provider) => provider.instanceId === ownInstance),
        models: choice.models,
        modelAgents: workspaceModelAgents(environmentId),
      });
    };
    if (choice.models === "company") {
      progress("models");
      await renewOwnGatewayKey(environmentId);
      if (!wanted()) return;
      const listed = () => listsOwnGateway(environmentId);
      if (!(await providersUntil(environmentId, listed, LISTED_WAIT_MS, wanted))) {
        if (!wanted()) return;
        throw new Error(
          ownGatewayModelsLate(readEnvironment(environmentId)?.label ?? environmentId),
        );
      }
      const known = (there: ReadonlyArray<ServerProvider>) => {
        const now = plan();
        return (now.kind === "same" && now.agent === null) || companyModelsRead(there);
      };
      await providersUntil(environmentId, known, MODELS_WAIT_MS, wanted);
    } else {
      progress("ownModels");
      const provider = ownAccountProvider(
        here?.driver,
        readEnvironmentProviders(environmentId) ?? [],
        here?.auth,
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
      ownInstance = instanceId;
      // The account the chat runs on here, or the workspace's own that the person chose instead.
      const agreed = (there: ReadonlyArray<ServerProvider>) => {
        const auth = there.find((each) => each.instanceId === instanceId)?.auth;
        const account = auth === undefined ? "signedOut" : ownAccountThere(here?.auth, auth);
        return (
          account === "same" ||
          (account !== "signedOut" &&
            accountKey(auth!) === useCloudSwitchStore.getState().open?.choice.account)
        );
      };
      if (!agreed(readEnvironmentProviders(environmentId) ?? [])) {
        step({
          kind: "signIn",
          environmentId,
          instanceId,
          account: ownAccountName(provider.driver),
        });
        await providersUntil(environmentId, agreed, null, wanted);
        progress("ownModels");
        await providersUntil(
          environmentId,
          (there) => there.some((each) => each.instanceId === instanceId && each.models.length > 0),
          MODELS_WAIT_MS,
          wanted,
        );
      }
    }
    // Asked again when what was picked, also before a Retry, is no longer offered there.
    let agreedOn: Parameters<typeof agreedModel>[1] = choice;
    let modelSelection: ModelSelection | null = null;
    while (modelSelection === null) {
      if (!wanted()) return;
      const found = plan();
      modelSelection = agreedModel(found, agreedOn);
      if (modelSelection !== null) break;
      if (found.kind === "missing" && found.choices.length === 0)
        throw new Error(m(msg("Your workspace offers no models yet. Try again in a moment.")));
      agreedOn = { agent: null, picked: await ask({ kind: "model", plan: found }) };
      if (agreedOn.picked === null) return;
    }

    endIfSwitched(signedIn);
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
          ? linkProblem(linked.value.error)
          : m(msg("LibraOS Engine didn’t finish the command.")),
      );

    // From here the server owns the move, and the chat stays here if it fails.
    endIfSwitched(signedIn);
    progress("move");
    const earlier = readThreadShell(threadRef)?.handoff?.handoffId;
    owesQueuedText(threadRef, earlier, choice.queued);
    const moved = await runAtomCommand(
      appAtomRegistry,
      threadHandoffEnvironment.start,
      {
        environmentId: engine,
        input: {
          threadId: threadRef.threadId,
          environmentId,
          ...(project.isScratch ? {} : { projectId }),
          quiet: {
            modelSelection,
            ...(choice.queued.length === 0
              ? {}
              : { queued: choice.queued.map(({ messageId }) => messageId) }),
          },
        },
      },
      { reportFailure: false },
    );
    let handoff = moved._tag === "Success" ? moved.value : null;
    if (moved._tag === "Failure") {
      const error = squashAtomCommandFailure(moved);
      // Anything but the server's own "it didn't move" leaves open whether the chat is there.
      if (!isMoveError(error) || error.confirming === true) {
        progress("confirm");
        handoff = await moveOutcome(threadRef, { earlier, started: isMoveError(error) }, wanted);
        if (!wanted()) return;
      }
      if (handoff === null || handoff.state === "failed") {
        keepsQueuedText(threadRef);
        const failure =
          handoff !== null
            ? { ...handoff, message: handoff.lastError }
            : isMoveError(error) && error;
        if (!failure) throw new Error(thrownErrorMessage(error, m) ?? m(msg("An error occurred.")));
        running = null;
        return setPhase({
          kind: "failed",
          ...moveProblem(m, failure),
          sentMeanwhile: failure.code === "message_sent",
        });
      }
    }
    if (handoff !== null) queuedTextGoesWith(threadRef, handoff.handoffId);
    running = null;
    useCloudSwitchStore.setState({ open: null });
    // Still waiting for the running turn: the chat's own notice says so, and follows it there.
    if (handoff?.state === "departed")
      opened(scopeThreadRef(handoff.environmentId, handoff.threadId));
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

/** Tries the workspace's GitHub access again, as after a sign-in made some other way. */
export const retryCloudGitHub = () => running?.answer?.(null);

/** The person's click on the agreement they were shown; false when it wasn't recorded. */
export async function acceptSwitchAgreement(engine: EnvironmentId, sha256: string) {
  const waiting = running;
  if (!(await recordAgreement(engine, sha256))) return false;
  if (running === waiting) waiting?.answer?.(null);
  return true;
}

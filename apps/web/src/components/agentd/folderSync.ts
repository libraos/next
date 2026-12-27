import { useAtomValue } from "@effect/atom-react";
import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeProjectRef,
} from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AgentdFolderSyncError,
  type AgentdFolderSyncAnswerDeletionInput,
  type AgentdFolderSyncId,
  type AgentdFolderSyncStarted,
  type AgentdFolderSyncUndoInput,
} from "@t3tools/contracts/agentdFolderSync";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-react";

import { m } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { agentdEnvironment } from "../../lib/agentdEnvironment";
import { libraosGatewayQueries } from "../../lib/libraosGatewayState";
import { libraosAccountKey } from "../../lib/libraosGatewayState.logic";
import { waitForProject } from "../../state/entities";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { environmentProjects } from "../../state/projects";
import { environmentThreadShells } from "../../state/threads";
import { waitForAtomValue } from "../../state/waitForAtomValue";
import { storedAtom } from "./storedAtom";
import type { CloudWorkspaces } from "./cloudRun.logic";
import {
  copyKey,
  type FolderAnswer,
  folderAnswerKey,
  FolderAnswers,
  type FolderCheck,
  type FolderPlan,
  folderPlan,
  FOLDER_ANSWERS_KEY,
  turnsWithSaves,
} from "./folderSync.logic";
import { folderHereAtom, folderOfCopyAtom, foldersAtom, noFolderAtom } from "./folderSyncState";

/** The folder on this computer that a project in a workspace is the copy of. */
export const useFolderOfCopy = (project: ScopedProjectRef | null) =>
  useAtomValue(project === null ? noFolderAtom : folderOfCopyAtom(copyKey(project)));
export const readFolderOfCopy = (project: ScopedProjectRef) =>
  appAtomRegistry.get(folderOfCopyAtom(copyKey(project)));

/** The state of a project's own folder on this computer; null when it has no copy. */
export const useFolderHere = (project: ScopedProjectRef | null) =>
  useAtomValue(project === null ? noFolderAtom : folderHereAtom(copyKey(project)));

// Apart from the shell, which changes with every message.
const projectOfChatAtom = Atom.family((key: string) => {
  const thread = parseScopedThreadKey(key);
  return Atom.make((get) => {
    const shell = thread && get(environmentThreadShells.threadShellAtom(thread));
    return shell ? copyKey(scopeProjectRef(shell.environmentId, shell.projectId)) : null;
  }).pipe(Atom.withLabel(`agentd-project-of-chat:${key}`));
});
const folderOfChatAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    const project = get(projectOfChatAtom(key));
    return project === null ? null : get(folderOfCopyAtom(project));
  }).pipe(Atom.withLabel(`agentd-folder-of-chat:${key}`)),
);

const turnsWithSavesAtom = Atom.family((key: string) => {
  const thread = parseScopedThreadKey(key);
  return Atom.make((get) => {
    const folder = get(folderOfChatAtom(key));
    return folder === null || thread === null ? "" : turnsWithSaves(folder, thread.threadId);
  }).pipe(Atom.withLabel(`agentd-turns-with-saves:${key}`));
});
const noTurnsAtom = Atom.make("").pipe(Atom.withLabel("agentd-turns-with-saves:none"));

/** The folder on this computer that a started chat works in the copy of. */
export const useFolderOfChat = (thread: ScopedThreadRef | null) =>
  useAtomValue(thread === null ? noFolderAtom : folderOfChatAtom(scopedThreadKey(thread)));

/** The turns of a chat that saved files here, for its timeline; changes only when they do. */
export const useTurnsWithSaves = (thread: ScopedThreadRef | null) =>
  useAtomValue(thread === null ? noTurnsAtom : turnsWithSavesAtom(scopedThreadKey(thread)));

interface FolderPlace {
  readonly environmentId: EnvironmentId;
  readonly folder: string;
  readonly copyRoot: string;
}
const samePlace = (a: FolderPlace | null, b: FolderPlace | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.environmentId === b.environmentId &&
    a.folder === b.folder &&
    a.copyRoot === b.copyRoot);
const placeOfChatAtom = Atom.family((key: string) =>
  Atom.make((get): FolderPlace | null => {
    const environmentId = get(primaryEnvironmentIdAtom);
    const folder = get(folderOfChatAtom(key));
    if (environmentId === null || !folder?.copy) return null;
    const copyRoot = get(environmentProjects.projectAtom(folder.copy))?.workspaceRoot;
    return copyRoot === undefined ? null : { environmentId, folder: folder.folder, copyRoot };
  }).pipe(
    // Every reply reads it for its file links, and the folder's state changes with each file moved.
    Atom.withEquality(samePlace),
    Atom.withLabel(`agentd-folder-place-of-chat:${key}`),
  ),
);
const noPlaceAtom = Atom.make<FolderPlace | null>(null).pipe(
  Atom.withLabel("agentd-folder-place-of-chat:none"),
);

/** Where the files of the copy a chat works in are, here and there; null for any other chat. */
export const useFolderPlaceOfChat = (thread: ScopedThreadRef | null) =>
  useAtomValue(thread === null ? noPlaceAtom : placeOfChatAtom(scopedThreadKey(thread)));

const FIRST_ANSWER_MS = 5_000;

/** Waits for the server's first word on the folders: a Send right after the start comes earlier. */
export const foldersSettled = () =>
  waitForAtomValue({
    registry: appAtomRegistry,
    atom: foldersAtom,
    predicate: (folders) => folders !== null,
    timeoutMs: FIRST_ANSWER_MS,
  });
export const foldersKnown = () => appAtomRegistry.get(foldersAtom) !== null;

const NO_ANSWERS: FolderAnswers = {};

const answersAtom = storedAtom(FOLDER_ANSWERS_KEY, NO_ANSWERS, FolderAnswers);

/** Whose answers count: the account signed in on this computer. */
const answersOfAtom = Atom.make((get) => {
  const engine = get(primaryEnvironmentIdAtom);
  // Not of the status, which after a switch still names the account before it (core#2181).
  const account = engine === null ? null : get(libraosGatewayQueries.signedIn(engine));
  return account ? libraosAccountKey(account) : null;
}).pipe(Atom.withLabel("agentd-folder-answers-of"));

type AnsweredFolder = Parameters<typeof folderAnswerKey>[1];
const answerIn = (answers: FolderAnswers, account: string | null, folder: AnsweredFolder | null) =>
  account === null || folder === null ? undefined : answers[folderAnswerKey(account, folder)];

/** What the person said the folder's new chats do; `known` once it is clear who is signed in. */
export function useFolderAnswer(folder: AnsweredFolder | null) {
  const account = useAtomValue(answersOfAtom);
  return { known: account !== null, answer: answerIn(useAtomValue(answersAtom), account, folder) };
}

/** Kept for the folder and the account; null has the next message ask again. */
export function keepFolderAnswer(folder: AnsweredFolder, answer: FolderAnswer | null) {
  const account = appAtomRegistry.get(answersOfAtom);
  if (account === null) return;
  const key = folderAnswerKey(account, folder);
  writeLocalStorageValue(
    FOLDER_ANSWERS_KEY,
    ({ [key]: _previous, ...others }) => (answer === null ? others : { ...others, [key]: answer }),
    NO_ANSWERS,
    FolderAnswers,
  );
}

const isFolderError = Schema.is(AgentdFolderSyncError);

/** The server's own reason, or null for a failure that isn't its answer. */
const folderErrorReason = (cause: unknown) => (isFolderError(cause) ? cause.reason : null);

/** What went wrong, in the person's language where the reason alone says it. */
export function folderProblem(cause: unknown): string {
  switch (folderErrorReason(cause)) {
    case "signed_out":
      return m(msg("Sign in to LibraOS on this computer first."));
    case "not_this_computer":
      return m(msg("Only the app on the computer that has the folder can copy it to Cloud."));
    case "workspace_unreachable":
      return m(msg("Your cloud workspace didn’t answer. Try again in a moment."));
    case "workspace_older":
      return m(msg("Your workspace still runs an older LibraOS Next."));
    case "workspace_disk_full":
      return m(msg("Your cloud workspace has no space left."));
    case "disk_full":
      return m(msg("This computer’s disk is full."));
    case "undo_expired":
      return m(msg("The earlier versions of these files are no longer kept."));
    case "folder_refused":
      return folderStaysReason((isFolderError(cause) && cause.refusal) || "unknown");
    default:
      return thrownErrorMessage(cause, m) ?? m(msg("An error occurred."));
  }
}

async function run<W, A, E>(command: AtomCommand<W, A, E>, target: W): Promise<A> {
  const result = await runAtomCommand(appAtomRegistry, command, target, { reportFailure: false });
  if (result._tag === "Success") return result.value;
  throw squashAtomCommandFailure(result);
}

/** Whether a project's folder can be copied, and what would go: read from disk as it is asked. */
const checkAtom = Atom.family((key: string) =>
  Atom.make(
    Effect.promise((): Promise<FolderCheck> => {
      const [environmentId, projectId] = key.split("\u0000");
      return run(agentdEnvironment.folderSyncCheck, {
        environmentId: environmentId as EnvironmentId,
        input: { projectId: projectId as ScopedProjectRef["projectId"] },
      }).catch(() => "failed" as const);
    }),
  ).pipe(Atom.setIdleTTL(0), Atom.withLabel(`agentd-folder-check:${key}`)),
);

const PICKED = "\u0000picked";
const UNREAD: FolderPlan = { kind: "unread" };
const planAtom = Atom.family((planKey: string) => {
  const picked = planKey.endsWith(PICKED);
  const key = picked ? planKey.slice(0, -PICKED.length) : planKey;
  const [environmentId, projectId] = key.split("\u0000");
  const project = {
    environmentId: environmentId as EnvironmentId,
    projectId: projectId as ScopedProjectRef["projectId"],
  };
  return Atom.make((get): FolderPlan => {
    // Only this computer's own server copies its folders.
    if (get(primaryEnvironmentIdAtom) !== environmentId) return { kind: "here", why: "unknown" };
    const shown = get(environmentProjects.projectAtom(project));
    if (shown === null || get(foldersAtom) === null) return UNREAD;
    const folder = get(folderHereAtom(key));
    const answer = answerIn(get(answersAtom), get(answersOfAtom), shown);
    const plan = (check: FolderCheck | null) =>
      folderPlan({ folder, answer: picked && answer === "here" ? undefined : answer, check });
    const without = plan(null);
    // The disk is read only where the check decides, and what it said before a new look is old.
    if (without.kind !== "unread") return without;
    const check = get(checkAtom(key));
    return plan(check.waiting ? null : AsyncResult.getOrElse(check, () => null));
  }).pipe(Atom.withLabel(`agentd-folder-plan:${planKey}`));
});

/**
 * Where a new chat in a folder without a Git remote runs when Cloud would be its place. `picked`:
 * the person chose Cloud for this chat, so an earlier no for the folder is asked again.
 */
export const folderPlanAtom = (project: ScopedProjectRef, picked: boolean) =>
  planAtom(`${copyKey(project)}${picked ? PICKED : ""}`);

const PLAN_MS = 30_000;

/** The plan once the server has said; still unread when it hasn't in time. */
export async function settleFolderPlan(
  project: ScopedProjectRef,
  picked: boolean,
): Promise<FolderPlan> {
  const atom = folderPlanAtom(project, picked);
  await waitForAtomValue({
    registry: appAtomRegistry,
    atom,
    predicate: (plan) => plan.kind !== "unread",
    timeoutMs: PLAN_MS,
  });
  return appAtomRegistry.get(atom);
}

type StaysWhy = Extract<FolderPlan, { kind: "here" }>["why"];

/** Why a folder can't be copied, in one short sentence. */
export function folderStaysReason(why: StaysWhy): string {
  switch (why) {
    case "too_large":
      return m(msg("This folder is over the 50 MB that Cloud can take."));
    case "too_many_files":
      return m(msg("This folder has more than the 10,000 files that Cloud can take."));
    case "home_folder":
      return m(msg("This is your whole home folder. Add only the folder you work in."));
    case "drive_root":
      return m(msg("This is a whole drive. Add only the folder you work in."));
    case "personal_folder":
      return m(msg("This is all of a folder like Documents. Add only the folder you work in."));
    case "system_folder":
      return m(msg("This folder belongs to the system or to LibraOS Next."));
    case "missing":
      return m(msg("This folder isn’t where it was on this computer."));
    case "unreadable":
      return m(msg("LibraOS Next isn’t allowed to read this folder."));
    case "chosen":
    case "unknown":
      return m(msg("Cloud can’t open the files in this folder."));
  }
}

/** The line of a new chat that runs on this computer; null when the person chose that. */
export function folderStaysLine(why: StaysWhy): string | null {
  switch (why) {
    case "chosen":
      return null;
    case "too_large":
      return m(msg("Runs on this computer, because this folder is over the 50 MB Cloud can take."));
    case "too_many_files":
      return m(msg("Runs on this computer, because this folder has more than 10,000 files."));
    case "home_folder":
      return m(msg("Runs on this computer, because this is your whole home folder."));
    case "drive_root":
      return m(msg("Runs on this computer, because this is a whole drive."));
    case "personal_folder":
      return m(msg("Runs on this computer, because this is all of a folder like Documents."));
    case "system_folder":
      return m(msg("Runs on this computer, because this folder belongs to the system."));
    case "missing":
      return m(msg("Runs on this computer, because this folder isn’t where it was."));
    case "unreadable":
      return m(msg("Runs on this computer, because LibraOS Next can’t read this folder."));
    case "unknown":
      return m(msg("Runs on this computer, because Cloud can’t open the files in this folder."));
  }
}

/** Has the server look at the folder again; the plan is unread until it has. */
export const checkFolderAgain = (project: ScopedProjectRef) =>
  appAtomRegistry.refresh(checkAtom(copyKey(project)));

/**
 * The workspace that has the copy of a folder, or that the project is a copy in, while it is among
 * `there`: a second one isn't made.
 */
export function workspaceOfCopy(project: ScopedProjectRef, there: CloudWorkspaces): string | null {
  const copied = appAtomRegistry.get(folderHereAtom(copyKey(project))) ?? readFolderOfCopy(project);
  return copied !== null && there.workspaces.some((each) => each.name === copied.workspace)
    ? copied.workspace
    : null;
}

const COPY_SHOWN_MS = 30_000;

/** Copies the folder to the workspace, or finds the copy there, and waits until the app has it. */
export async function copyFolderTo(
  folder: ScopedProjectRef,
  workspace: string,
): Promise<ScopedProjectRef> {
  const { environmentId, projectId } = await startFolder(folder, workspace);
  const copy = { environmentId, projectId };
  await waitForProject(copy, COPY_SHOWN_MS);
  // The step before the message goes by it: a copy made earlier can lack what changed here since.
  const listed = await waitForAtomValue({
    registry: appAtomRegistry,
    atom: folderOfCopyAtom(copyKey(copy)),
    predicate: (known) => known !== null,
    timeoutMs: COPY_SHOWN_MS,
  });
  if (!listed) throw new Error(m(msg("The project did not appear in the desktop app.")));
  return copy;
}

/** Copies the folder to the workspace, or finds the copy it has there. */
export const startFolder = (
  folder: ScopedProjectRef,
  workspace: string,
): Promise<AgentdFolderSyncStarted> =>
  run(agentdEnvironment.folderSyncStart, {
    environmentId: folder.environmentId,
    input: { projectId: folder.projectId, workspace },
  });

export const bringFolderUpToDate = (engine: EnvironmentId, folderId: AgentdFolderSyncId) =>
  run(agentdEnvironment.folderSyncBringUpToDate, { environmentId: engine, input: { folderId } });

export const undoSave = (engine: EnvironmentId, input: AgentdFolderSyncUndoInput) =>
  run(agentdEnvironment.folderSyncUndo, { environmentId: engine, input });

export const answerDeletion = (engine: EnvironmentId, input: AgentdFolderSyncAnswerDeletionInput) =>
  run(agentdEnvironment.folderSyncAnswerDeletion, { environmentId: engine, input });

/** Ends the saving; the folder and the copy both keep their files. */
export const forgetFolder = (engine: EnvironmentId, folderId: AgentdFolderSyncId) =>
  run(agentdEnvironment.folderSyncForget, { environmentId: engine, input: { folderId } });

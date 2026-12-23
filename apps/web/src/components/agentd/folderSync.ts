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
  type EnvironmentId,
  type ScopedProjectRef,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { msg } from "gt-react";
import { create } from "zustand";

import { m } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { agentdEnvironment } from "../../lib/agentdEnvironment";
import { readProject } from "../../state/entities";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { environmentThreadShells } from "../../state/threads";
import { waitForAtomValue } from "../../state/waitForAtomValue";
import {
  copyKey,
  type FolderAnswer,
  folderAnswerKey,
  FolderAnswers,
  type FolderCheck,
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
export const readFolderHere = (project: ScopedProjectRef) =>
  appAtomRegistry.get(folderHereAtom(copyKey(project)));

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

/** Where the files of the copy a chat works in are on this computer; null for any other chat. */
export function readFolderOfChat(thread: ScopedThreadRef) {
  const engine = appAtomRegistry.get(primaryEnvironmentIdAtom);
  const folder = appAtomRegistry.get(folderOfChatAtom(scopedThreadKey(thread)));
  const copyRoot = folder?.copy ? readProject(folder.copy)?.workspaceRoot : undefined;
  return engine === null || folder === null || copyRoot === undefined
    ? null
    : { environmentId: engine, folder: folder.folder, copyRoot };
}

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

export const useFolderStore = create<{
  readonly answers: FolderAnswers;
  /** By project: whether its folder can be copied, as its server last said. */
  readonly checks: Readonly<Record<string, FolderCheck>>;
  /** The folder whose details are open. */
  readonly details: AgentdFolderSyncId | null;
}>(() => ({
  answers: readLocalStorageValue(FOLDER_ANSWERS_KEY, NO_ANSWERS, FolderAnswers),
  checks: {},
  details: null,
}));

/** Kept for the folder; choosing Cloud in Run on asks again after a no. */
export function keepFolderAnswer(
  account: string,
  folder: Parameters<typeof folderAnswerKey>[1],
  answer: FolderAnswer,
) {
  const key = folderAnswerKey(account, folder);
  const answers = { ...useFolderStore.getState().answers, [key]: answer };
  useFolderStore.setState({ answers });
  writeLocalStorageValue(FOLDER_ANSWERS_KEY, answers, NO_ANSWERS, FolderAnswers);
}

export const showFolderDetails = (details: AgentdFolderSyncId | null) =>
  useFolderStore.setState({ details });

const isFolderError = Schema.is(AgentdFolderSyncError);

/** The server's own reason, or null for a failure that isn't its answer. */
export const folderErrorReason = (cause: unknown) => (isFolderError(cause) ? cause.reason : null);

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
      return m(msg("Your cloud workspace runs an older LibraOS Next, which can’t take folders."));
    case "workspace_disk_full":
      return m(msg("Your cloud workspace has no space left."));
    case "disk_full":
      return m(msg("This computer’s disk is full."));
    case "undo_expired":
      return m(msg("The earlier versions of these files are no longer kept."));
    default:
      return thrownErrorMessage(cause, m) ?? m(msg("An error occurred."));
  }
}

async function run<W, A, E>(command: AtomCommand<W, A, E>, target: W): Promise<A> {
  const result = await runAtomCommand(appAtomRegistry, command, target, { reportFailure: false });
  if (result._tag === "Success") return result.value;
  throw squashAtomCommandFailure(result);
}

/** Asks whether the project's folder can be copied, and what would go. */
export async function checkFolder(project: ScopedProjectRef): Promise<FolderCheck> {
  const { environmentId, projectId } = project;
  const check = await run(agentdEnvironment.folderSyncCheck, {
    environmentId,
    input: { projectId },
  }).catch(() => "failed" as const);
  useFolderStore.setState(({ checks }) => ({
    checks: { ...checks, [copyKey(project)]: check },
  }));
  return check;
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

import type {
  AgentdFolderSync,
  AgentdFolderSyncCheck,
  AgentdFolderSyncDeletion,
  AgentdFolderSyncRefusal,
  AgentdFolderSyncSave,
  AgentdFolderSyncSavedFile,
  AgentdFolderSyncStays,
  AgentdFolderSyncWaitReason,
} from "@t3tools/contracts/agentdFolderSync";
import {
  type EnvironmentId,
  type ProjectId,
  RunId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import * as Schema from "effect/Schema";

// What the app shows of a folder that isn't in Git and its copy in a workspace (core#2185). This
// computer's server keeps the state and does the work.

/** What the person said a folder's new chats do; kept for the folder and the LibraOS account. */
export const FolderAnswer = Schema.Literals(["copy", "here"]);
export type FolderAnswer = typeof FolderAnswer.Type;
export const FolderAnswers = Schema.Record(Schema.String, FolderAnswer);
export type FolderAnswers = typeof FolderAnswers.Type;
export const FOLDER_ANSWERS_KEY = "libraos:folder-copies:v1";

/** By folder: what stays in the workspace and the person was told of. */
export const DismissedStays = Schema.Record(Schema.String, Schema.Array(Schema.String));
export type DismissedStays = typeof DismissedStays.Type;
export const DISMISSED_STAYS_KEY = "libraos:folder-stays-told:v1";

export const folderAnswerKey = (
  account: string,
  folder: { readonly environmentId: EnvironmentId; readonly workspaceRoot: string },
) => `${account}\n${folder.environmentId}\n${folder.workspaceRoot}`;

/** Where a new chat in a folder without a Git remote runs when Cloud would be its place. */
export type FolderPlan =
  /** Its server hasn't said yet. */
  | { readonly kind: "unread" }
  /** In Cloud, on a copy. `ask`: the person hasn't agreed to one for this folder yet. */
  | { readonly kind: "copy"; readonly ask: AllowedCheck | null }
  /** On this computer: they chose that, the folder can't be copied, or its server can't say. */
  | { readonly kind: "here"; readonly why: "chosen" | "unknown" | AgentdFolderSyncRefusal };

export type AllowedCheck = Extract<AgentdFolderSyncCheck, { readonly allowed: true }>;
/** "failed" when the server couldn't say. */
export type FolderCheck = AgentdFolderSyncCheck | "failed";

export function folderPlan(input: {
  /** The folder's copy, if it has one. */
  readonly folder: AgentdFolderSync | null;
  readonly answer: FolderAnswer | undefined;
  /** Null while it is read. */
  readonly check: FolderCheck | null;
}): FolderPlan {
  const { folder, answer, check } = input;
  if (answer === "here") return { kind: "here", why: "chosen" };
  // A copy that is there was agreed to, and is kept in step whatever the folder grew to.
  if (folder?.copy != null) return { kind: "copy", ask: null };
  if (check === null) return { kind: "unread" };
  if (check === "failed") return { kind: "here", why: "unknown" };
  if (!check.allowed) return { kind: "here", why: check.refusal };
  return { kind: "copy", ask: answer === "copy" ? null : check };
}

/** As the projects' atoms key one (`projectKey`). */
export const copyKey = (ref: ScopedProjectRef) => `${ref.environmentId}\u0000${ref.projectId}`;

/** The folder each copy was made from, by the copy's project. */
export function foldersByCopy(
  folders: ReadonlyArray<AgentdFolderSync>,
): ReadonlyMap<string, AgentdFolderSync> {
  return new Map(
    folders.flatMap((folder) => (folder.copy === null ? [] : [[copyKey(folder.copy), folder]])),
  );
}

/** A folder has a copy in each workspace it was started in: the one in use, else the last. */
export function folderOfProject(
  folders: ReadonlyArray<AgentdFolderSync>,
  projectId: ProjectId,
): AgentdFolderSync | null {
  const copies = folders.filter((folder) => folder.projectId === projectId);
  const inUse = ({ status }: AgentdFolderSync) =>
    status.state !== "waiting" || status.reason !== "workspace_gone";
  return copies.findLast(inUse) ?? copies.at(-1) ?? null;
}

/** The turn of a thread that a save or a deletion belongs to: its last one named. */
const lastTurnOf = (
  { turns }: Pick<AgentdFolderSyncSave, "turns"> | Pick<AgentdFolderSyncDeletion, "turns">,
  threadId: ThreadId,
) => turns.findLast((turn) => turn.threadId === threadId)?.runId;

/** The saves shown after a turn. */
export const savesOfTurn = (
  folder: AgentdFolderSync,
  threadId: ThreadId,
  runId: RunId,
): ReadonlyArray<AgentdFolderSyncSave> =>
  folder.saves.filter((save) => lastTurnOf(save, threadId) === runId);

/** The turns of a chat that have a save to show; the same string while they don't change. */
export const turnsWithSaves = (folder: AgentdFolderSync, threadId: ThreadId): string =>
  [...new Set(folder.saves.flatMap((save) => lastTurnOf(save, threadId) ?? []))].join("\n");

/** The newest save, shown at the end of each chat there when no turn made it. */
export function saveOfNobody(folder: AgentdFolderSync): AgentdFolderSyncSave | null {
  const newest = folder.saves.at(-1);
  return newest !== undefined && newest.turns.length === 0 ? newest : null;
}

/** The deletions a chat asks about: those of its own turns, and those nobody's turn made. */
export const deletionsToAsk = (
  folder: AgentdFolderSync,
  threadId: ThreadId,
): ReadonlyArray<AgentdFolderSyncDeletion> =>
  folder.deletions.filter(
    (deletion) =>
      deletion.turns.length === 0 || deletion.turns.some((turn) => turn.threadId === threadId),
  );

export interface SaveParts {
  /** New and changed files. The totals count what the save doesn't list too. */
  readonly saved: ReadonlyArray<AgentdFolderSyncSavedFile>;
  readonly savedTotal: number;
  /** Cloud's versions saved beside files changed on both sides. */
  readonly beside: ReadonlyArray<{ readonly path: string; readonly of: string }>;
  readonly deleted: ReadonlyArray<string>;
  readonly deletedTotal: number;
}

export function partsOfSave(save: AgentdFolderSyncSave): SaveParts {
  const { totals } = save;
  const saved = save.files.filter((file) => file.change === "new" || file.change === "changed");
  const beside = save.files.flatMap((file) =>
    file.change === "beside" ? [{ path: file.path, of: file.of ?? file.path }] : [],
  );
  const deleted = save.files.flatMap((file) => (file.change === "deleted" ? [file.path] : []));
  return {
    saved,
    savedTotal: totals
      ? totals.new + totals.changed
      : saved.length + Math.max(0, save.filesTotal - save.files.length),
    beside: save.conflicts ?? beside,
    deleted,
    deletedTotal: totals?.deleted ?? deleted.length,
  };
}

export interface FolderNotice {
  readonly reason: AgentdFolderSyncWaitReason;
  /** The files it is about, or that may not have come back. */
  readonly files: ReadonlyArray<string>;
}

/**
 * What the end of a chat says about its folder, if anything. An agent at work and a workspace that
 * sleeps with nothing left to save are how things go, not news.
 */
export function noticeOf(folder: AgentdFolderSync): FolderNotice | null {
  const { status, notBack } = folder;
  if (status.state !== "waiting" || status.reason === "turn_running") return null;
  const left = notBack.files.length > 0 || notBack.turnRunning;
  if (status.reason === "workspace_unreachable" && !left) return null;
  const files = status.files.length > 0 ? status.files : notBack.files;
  return { reason: status.reason, files };
}

/** Of what stays in the workspace, what the person hasn't waved away yet. */
export const staysThereToTell = (
  folder: AgentdFolderSync,
  known: ReadonlyArray<string>,
): ReadonlyArray<AgentdFolderSyncStays> =>
  folder.staysThere.filter(
    // Only what an agent made that is wanted here: `node_modules` and the like stay on each side.
    ({ path, reason }) =>
      (reason === "large" || reason === "name" || reason === "credentials") &&
      !known.includes(path),
  );

/** What stays on this computer, by reason, with the ones a person could miss first. */
export function staysByReason(stays: ReadonlyArray<AgentdFolderSyncStays>): ReadonlyArray<{
  readonly reason: AgentdFolderSyncStays["reason"];
  readonly paths: ReadonlyArray<string>;
}> {
  const order = [
    "credentials",
    "large",
    "unreadable",
    "name",
    "link",
    "ignored",
    "packages",
    "git",
  ] as const satisfies ReadonlyArray<AgentdFolderSyncStays["reason"]>;
  return order.flatMap((reason) => {
    const paths = stays.filter((each) => each.reason === reason).map((each) => each.path);
    return paths.length === 0 ? [] : [{ reason, paths }];
  });
}

/** A file of the folder on this computer, as its own system writes paths. */
function pathHere(folder: string, path: string): string {
  const separator = folder.includes("\\") && !folder.startsWith("/") ? "\\" : "/";
  return `${folder.replace(/[\\/]+$/, "")}${separator}${path.replaceAll("/", separator)}`;
}

/** The same file on this computer for a path in the copy; null for one outside it. */
export function copiedPathHere(input: {
  readonly folder: string;
  readonly copyRoot: string;
  readonly path: string;
}): string | null {
  const root = input.copyRoot.replace(/\/+$/, "");
  if (input.path === root) return input.folder;
  if (!input.path.startsWith(`${root}/`)) return null;
  const relative = input.path.slice(root.length + 1);
  return relative.split("/").some((part) => part === "..")
    ? null
    : pathHere(input.folder, relative);
}

/** Puts a row after the last one of each turn that has a save. The same rows when none has. */
export function withSavedRows<Row>(
  rows: Row[],
  turns: string,
  runOf: (row: Row) => string | null | undefined,
  savedRow: (runId: RunId, after: Row) => Row,
): Row[] {
  if (turns === "") return rows;
  const lastRow = new Map<number, RunId>();
  for (const turn of turns.split("\n")) {
    const index = rows.findLastIndex((row) => runOf(row) === turn);
    if (index >= 0) lastRow.set(index, RunId.make(turn));
  }
  if (lastRow.size === 0) return rows;
  return rows.flatMap((row, index) => {
    const runId = lastRow.get(index);
    return runId === undefined ? [row] : [row, savedRow(runId, row)];
  });
}

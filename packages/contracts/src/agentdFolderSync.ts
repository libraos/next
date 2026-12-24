import * as Schema from "effect/Schema";

import { AgentdWorkspaceName } from "./agentd.ts";
import {
  EnvironmentId,
  NonNegativeInt,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

// A folder of this computer that isn't in Git, copied to the person's cloud workspace and kept in
// step with it (core#2185). This computer's server owns the state and does all of the work; the
// app shows it and answers its questions. Every path is relative to the folder, with "/".

export const AgentdFolderSyncId = TrimmedNonEmptyString.pipe(Schema.brand("AgentdFolderSyncId"));
export type AgentdFolderSyncId = typeof AgentdFolderSyncId.Type;

/** At most this much is copied at first. Later it is the most of one file, and of one new folder. */
export const AGENTD_FOLDER_SYNC_MAX_BYTES = 50 * 1024 * 1024;
export const AGENTD_FOLDER_SYNC_MAX_FILES = 10_000;

/** Why a folder can't be copied. The thread runs on this computer then. */
export const AgentdFolderSyncRefusal = Schema.Literals([
  /** It isn't there, or isn't a folder. */
  "missing",
  "unreadable",
  "home_folder",
  "drive_root",
  /** Desktop, Documents or Downloads as a whole, or a cloud drive's own folder. */
  "personal_folder",
  /** The system's or this app's own folder, or one that holds it. */
  "system_folder",
  "too_large",
  "too_many_files",
]);
export type AgentdFolderSyncRefusal = typeof AgentdFolderSyncRefusal.Type;

/** A file or folder that is not copied. A folder is named once, not by what is in it. */
export const AgentdFolderSyncStays = Schema.Struct({
  path: Schema.String,
  reason: Schema.Literals([
    /** `.env` and other files that hold keys or passwords. */
    "credentials",
    /** `node_modules`: installed again where it is needed. */
    "packages",
    /** A `.gitignore` in the folder leaves it out. */
    "ignored",
    /** A `.git` folder: the copy has the files, not the history. */
    "git",
    "link",
    /** A name not every computer can hold, or one that differs from another only in case. */
    "name",
    /** A file, or a new folder as a whole, over the limit. */
    "large",
    "unreadable",
  ]),
});
export type AgentdFolderSyncStays = typeof AgentdFolderSyncStays.Type;

/** The first of them; `staysTotal` beside it counts all. */
export const AGENTD_FOLDER_SYNC_MAX_LISTED = 100;
/** The first files of one save; `filesTotal` and `totals` count all. */
export const AGENTD_FOLDER_SYNC_MAX_LISTED_SAVED = 20;
/** Far more than people have; it bounds what each change of a folder sends. */
export const AGENTD_FOLDER_SYNC_MAX_LISTED_CONFLICTS = 1_000;

/** The project here whose folder it is. */
export const AgentdFolderSyncCheckInput = Schema.Struct({ projectId: ProjectId });
export type AgentdFolderSyncCheckInput = typeof AgentdFolderSyncCheckInput.Type;

export const AgentdFolderSyncCheck = Schema.Union([
  Schema.Struct({
    allowed: Schema.Literal(true),
    /** The folder's own name. */
    name: Schema.String,
    files: NonNegativeInt,
    bytes: NonNegativeInt,
    stays: Schema.Array(AgentdFolderSyncStays),
    staysTotal: NonNegativeInt,
  }),
  Schema.Struct({
    allowed: Schema.Literal(false),
    name: Schema.String,
    refusal: AgentdFolderSyncRefusal,
  }),
]);
export type AgentdFolderSyncCheck = typeof AgentdFolderSyncCheck.Type;

export const AgentdFolderSyncStartInput = Schema.Struct({
  projectId: ProjectId,
  /** A workspace this computer connected, awake and with a server that has `folderCopies`. */
  workspace: AgentdWorkspaceName,
});
export type AgentdFolderSyncStartInput = typeof AgentdFolderSyncStartInput.Type;

/**
 * The copy is there when this answers, and new threads go into `projectId` on `environmentId`. A
 * file that couldn't be read isn't in it yet: `bringUpToDate` before the first message says which.
 */
export const AgentdFolderSyncStarted = Schema.Struct({
  folderId: AgentdFolderSyncId,
  environmentId: EnvironmentId,
  projectId: ProjectId,
});
export type AgentdFolderSyncStarted = typeof AgentdFolderSyncStarted.Type;

/** A turn in the workspace, as its own server names it. */
export const AgentdFolderSyncTurn = Schema.Struct({ threadId: ThreadId, runId: RunId });
export type AgentdFolderSyncTurn = typeof AgentdFolderSyncTurn.Type;

/** What keeps a folder, or some of its files, from being in step. Each is tried again by itself. */
export const AgentdFolderSyncWaitReason = Schema.Literals([
  /** Asleep or offline. It is never woken to look: the changes are saved when it is awake again. */
  "workspace_unreachable",
  /** Removed, or no longer connected here. `notBack` says what may not have come back. */
  "workspace_gone",
  /** Its server has no `folderCopies`: update it with the `update` machine action. */
  "workspace_older",
  /** The copy is no longer in the workspace; starting it again makes a new one. */
  "copy_missing",
  "workspace_disk_full",
  /** An agent there is still working in the copy. */
  "turn_running",
  /** `files` are open in another program. */
  "file_open",
  /** `files` can't be written or read here. */
  "file_denied",
  "disk_full",
  /** The folder isn't where it was, as when its drive isn't connected. */
  "folder_missing",
  /** One of the sides has more files than can be compared. */
  "too_many_files",
  /** `files` changed here and are over the limit for one file: the copy has other versions. */
  "too_large",
  "signed_out",
  "failed",
]);
export type AgentdFolderSyncWaitReason = typeof AgentdFolderSyncWaitReason.Type;

export const AgentdFolderSyncStatus = Schema.Union([
  Schema.Struct({ state: Schema.Literal("in_step") }),
  Schema.Struct({
    state: Schema.Literal("syncing"),
    /** `checking` compares both sides; the others count files moved so far. */
    step: Schema.Literals(["checking", "to_cloud", "to_computer"]),
    files: NonNegativeInt,
    filesDone: NonNegativeInt,
  }),
  Schema.Struct({
    state: Schema.Literal("waiting"),
    reason: AgentdFolderSyncWaitReason,
    /**
     * The files it is about, when it is about some; for `turn_running` those changed here. Files
     * that wait for another reason are named once these are through.
     */
    files: Schema.Array(Schema.String),
    since: Schema.DateTimeUtc,
  }),
]);
export type AgentdFolderSyncStatus = typeof AgentdFolderSyncStatus.Type;

export const AgentdFolderSyncSavedFile = Schema.Struct({
  path: Schema.String,
  /**
   * `beside`: both sides had changed `of`, so neither was replaced, and this is the cloud's
   * version of it. `deleted` only after the person said so.
   */
  change: Schema.Literals(["new", "changed", "beside", "deleted"]),
  of: Schema.optionalKey(Schema.String),
});
export type AgentdFolderSyncSavedFile = typeof AgentdFolderSyncSavedFile.Type;

/** What one reply changed in the folder here. */
export const AgentdFolderSyncSave = Schema.Struct({
  saveId: TrimmedNonEmptyString,
  savedAt: Schema.DateTimeUtc,
  /**
   * The turns that ended since the save before, the last one last: more than one when threads
   * worked at the same time, or while this computer was away. None when no turn made the change.
   */
  turns: Schema.Array(AgentdFolderSyncTurn),
  files: Schema.Array(AgentdFolderSyncSavedFile),
  filesTotal: NonNegativeInt,
  /** How many files of each kind, those not listed too. Absent from an older server. */
  totals: Schema.optionalKey(
    Schema.Struct({
      new: NonNegativeInt,
      changed: NonNegativeInt,
      beside: NonNegativeInt,
      deleted: NonNegativeInt,
    }),
  ),
  /**
   * The files changed on both sides, also those `files` doesn't list: `path` is the cloud's version
   * of `of`. Absent when there are none, and from an older server.
   */
  conflicts: Schema.optionalKey(
    Schema.Array(Schema.Struct({ path: Schema.String, of: Schema.String })),
  ),
  /** `expired`: the old versions are no longer kept. */
  undo: Schema.Literals(["available", "undone", "expired"]),
});
export type AgentdFolderSyncSave = typeof AgentdFolderSyncSave.Type;

/** Files an agent deleted in the copy. They stay here until the person answers. */
export const AgentdFolderSyncDeletion = Schema.Struct({
  path: Schema.String,
  turns: Schema.Array(AgentdFolderSyncTurn),
  /** The version that was deleted, which the answer brings back. Absent from an older server. */
  version: Schema.optionalKey(Schema.String),
});
export type AgentdFolderSyncDeletion = typeof AgentdFolderSyncDeletion.Type;

/** A folder and its copy, for the account signed in now. */
export const AgentdFolderSync = Schema.Struct({
  folderId: AgentdFolderSyncId,
  /** The project here. */
  projectId: ProjectId,
  /** The folder's own name, which the copy's project has too. */
  name: Schema.String,
  /** Its path here. */
  folder: Schema.String,
  workspace: AgentdWorkspaceName,
  /** The copy's project there; null until the first copy is whole. */
  copy: Schema.NullOr(Schema.Struct({ environmentId: EnvironmentId, projectId: ProjectId })),
  status: AgentdFolderSyncStatus,
  /** When both sides were last the same. */
  inStepAt: Schema.NullOr(Schema.DateTimeUtc),
  /** The newest saves, the last one last. */
  saves: Schema.Array(AgentdFolderSyncSave),
  deletions: Schema.Array(AgentdFolderSyncDeletion),
  /** What stays on this computer. */
  stays: Schema.Array(AgentdFolderSyncStays),
  staysTotal: NonNegativeInt,
  /** What stays in the workspace, such as a result too large to come back. */
  staysThere: Schema.Array(AgentdFolderSyncStays),
  staysThereTotal: NonNegativeInt,
  /**
   * What is known not to have come back yet: files last seen changed there, and whether a turn
   * was running when the workspace was last heard from. Empty and false when all of it did.
   */
  notBack: Schema.Struct({ files: Schema.Array(Schema.String), turnRunning: Schema.Boolean }),
});
export type AgentdFolderSync = typeof AgentdFolderSync.Type;

/** `folders` once at the start and with each sign-in, then each change; `status` on the way. */
export const AgentdFolderSyncEvent = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("folders"), folders: Schema.Array(AgentdFolderSync) }),
  Schema.Struct({ kind: Schema.Literal("folder"), folder: AgentdFolderSync }),
  Schema.Struct({
    kind: Schema.Literal("status"),
    folderId: AgentdFolderSyncId,
    status: AgentdFolderSyncStatus,
  }),
  Schema.Struct({ kind: Schema.Literal("forgotten"), folderId: AgentdFolderSyncId }),
]);
export type AgentdFolderSyncEvent = typeof AgentdFolderSyncEvent.Type;

export const AgentdFolderSyncFolderInput = Schema.Struct({ folderId: AgentdFolderSyncId });
export type AgentdFolderSyncFolderInput = typeof AgentdFolderSyncFolderInput.Type;

/**
 * Before a message: sends what changed here, and saves what is waiting there. `ready` when the
 * copy has the newest version of every file but new ones that stay here; while an agent works
 * there, when nothing changed here. Otherwise `folder.status` has the reason, and the message can go
 * all the same, to an agent that may miss the files named there or see an older version of them.
 */
export const AgentdFolderSyncBroughtUpToDate = Schema.Struct({
  ready: Schema.Boolean,
  folder: AgentdFolderSync,
});
export type AgentdFolderSyncBroughtUpToDate = typeof AgentdFolderSyncBroughtUpToDate.Type;

const undoneSave = { folderId: AgentdFolderSyncId, saveId: TrimmedNonEmptyString };
/**
 * `edited` is for files changed here since the save. `ask` undoes nothing and names them; `replace`
 * puts their old version back too, keeping the newer one in the app's data; `leave` undoes the
 * rest. Both hold for the files and versions the person was asked about, which `asked` tells: after
 * another edit nothing is undone, and the answer `asks` again.
 */
export const AgentdFolderSyncUndoInput = Schema.Union([
  Schema.Struct({ ...undoneSave, edited: Schema.Literal("ask") }),
  Schema.Struct({
    ...undoneSave,
    edited: Schema.Literals(["replace", "leave"]),
    asked: Schema.String,
  }),
]);
export type AgentdFolderSyncUndoInput = typeof AgentdFolderSyncUndoInput.Type;

export const AgentdFolderSyncUndone = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("asks"),
    edited: Schema.Array(Schema.String),
    /** Goes back with the answer. */
    asked: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("undone"),
    files: Schema.Array(Schema.String),
    /** Changed since, and left as they are. */
    left: Schema.Array(Schema.String),
    /** Open in another program or not writable: Undo stays available for them. */
    waiting: Schema.Array(Schema.String),
  }),
]);
export type AgentdFolderSyncUndone = typeof AgentdFolderSyncUndone.Type;

export const AgentdFolderSyncAnswerDeletionInput = Schema.Struct({
  folderId: AgentdFolderSyncId,
  /** Of `deletions`; a path no longer in it is passed over. */
  paths: Schema.Array(Schema.String).check(Schema.isMaxLength(AGENTD_FOLDER_SYNC_MAX_FILES)),
  /** `delete` is a save of its own, so Undo puts the files back. `keep` puts them back there. */
  answer: Schema.Literals(["delete", "keep"]),
  /**
   * By path, the `version` the person was asked about. A question can stay on screen while a file
   * is edited and deleted anew: the answer is then not about that one. Send it always; without it,
   * the answer is taken for whichever version is asked about now.
   */
  versions: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});
export type AgentdFolderSyncAnswerDeletionInput = typeof AgentdFolderSyncAnswerDeletionInput.Type;

export const AgentdFolderSyncDeletionAnswered = Schema.Struct({
  deleted: Schema.Array(Schema.String),
  kept: Schema.Array(Schema.String),
  /** Open in another program or not writable: the question stays. */
  waiting: Schema.Array(Schema.String),
  /** Deleted in another version than the one answered for: it is asked about anew. */
  newer: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type AgentdFolderSyncDeletionAnswered = typeof AgentdFolderSyncDeletionAnswered.Type;

export class AgentdFolderSyncError extends Schema.TaggedError<AgentdFolderSyncError>()(
  "AgentdFolderSyncError",
  {
    reason: Schema.Literals([
      /** No such project, folder or save; the app's view is out of date. */
      "not_found",
      /** `refusal` says why. */
      "folder_refused",
      /** No LibraOS account is signed in on this computer. */
      "signed_out",
      /** Only the app on the computer that has the folder can start its copy. */
      "not_this_computer",
      /** `message` is LibraOS Engine's or the link's own sentence for the person. */
      "not_linked",
      "workspace_unreachable",
      "workspace_older",
      "workspace_disk_full",
      /** The save's old versions are no longer kept. */
      "undo_expired",
      "disk_full",
      "failed",
    ]),
    message: Schema.String,
    refusal: Schema.optionalKey(AgentdFolderSyncRefusal),
  },
) {}

// What the workspace's server serves for the copy of a folder, to a full-access link's session
// only. `copy` in the query is an id the computer made up, which nobody else knows.

const FOLDER_COPY_ROUTE_PREFIX = "/api/links/folder";
/** POST {@link FolderCopyOpenInput}: makes the copy's folder and project, or finds them. */
export const FOLDER_COPY_OPEN_ROUTE = `${FOLDER_COPY_ROUTE_PREFIX}/open`;
/** GET {@link FolderCopyManifest}. */
export const FOLDER_COPY_MANIFEST_ROUTE = `${FOLDER_COPY_ROUTE_PREFIX}/manifest`;
/** POST {@link FolderCopyReadInput}, answered with the files as frames. */
export const FOLDER_COPY_READ_ROUTE = `${FOLDER_COPY_ROUTE_PREFIX}/read`;
/** POST the changes as frames, answered with {@link FolderCopyReceived}. */
export const FOLDER_COPY_RECEIVE_ROUTE = `${FOLDER_COPY_ROUTE_PREFIX}/receive`;
/**
 * GET {@link FolderCopyActivity}, answered once its version isn't `seen` any more, or after a
 * while. Not a stream: the relay a workspace is reached through hands on whole answers only.
 */
export const FOLDER_COPY_ACTIVITY_ROUTE = `${FOLDER_COPY_ROUTE_PREFIX}/activity`;

export const FolderCopyId = Schema.String.check(Schema.isPattern(/^[0-9a-f-]{36}$/));

/** SHA-256 of a file's content, in hex. */
export const FolderCopyHash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

export const FolderCopyOpenInput = Schema.Struct({
  copy: FolderCopyId,
  name: Schema.String.check(Schema.isMaxLength(255)),
});
export type FolderCopyOpenInput = typeof FolderCopyOpenInput.Type;

export const FolderCopyOpened = Schema.Struct({
  projectId: ProjectId,
  /** The folder is new, so it holds nothing of an earlier copy. */
  created: Schema.Boolean,
});
export type FolderCopyOpened = typeof FolderCopyOpened.Type;

/** Whether an agent works in the copy, and the last ended turn of each of its threads. */
export const FolderCopyActivity = Schema.Struct({
  version: Schema.String,
  running: Schema.Boolean,
  ended: Schema.Array(AgentdFolderSyncTurn),
});
export type FolderCopyActivity = typeof FolderCopyActivity.Type;

export const FolderCopyFile = Schema.Struct({
  path: Schema.String,
  hash: FolderCopyHash,
  size: NonNegativeInt,
  /** Its owner may run it, which a new file on the other side takes over. */
  executable: Schema.optionalKey(Schema.Boolean),
});
export type FolderCopyFile = typeof FolderCopyFile.Type;

export const FolderCopyManifest = Schema.Struct({
  activity: FolderCopyActivity,
  files: Schema.Array(FolderCopyFile),
  /** Folders with nothing in them that would name them. */
  emptyFolders: Schema.Array(Schema.String),
  stays: Schema.Array(AgentdFolderSyncStays),
  /** Those of `stays` another program had in use just then: a later look can read them. */
  busy: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type FolderCopyManifest = typeof FolderCopyManifest.Type;

export const FolderCopyReadInput = Schema.Struct({
  files: Schema.Array(FolderCopyFile).check(Schema.isMaxLength(AGENTD_FOLDER_SYNC_MAX_FILES)),
});
export type FolderCopyReadInput = typeof FolderCopyReadInput.Type;

/**
 * One change to the copy, as a frame's head. It is made only while the file there still has the
 * content `expected` names (null: no such file), so nothing an agent changed since is replaced.
 */
export const FolderCopyChange = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("write"),
    path: Schema.String,
    hash: FolderCopyHash,
    size: NonNegativeInt,
    expected: Schema.NullOr(FolderCopyHash),
    executable: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    kind: Schema.Literal("delete"),
    path: Schema.String,
    expected: FolderCopyHash,
  }),
  Schema.Struct({ kind: Schema.Literal("folder"), path: Schema.String }),
]);
export type FolderCopyChange = typeof FolderCopyChange.Type;

export const FolderCopyReceived = Schema.Struct({
  /** One for each change, in order. */
  results: Schema.Array(
    /** `changed`: the file there isn't the expected one any more. `running`: an agent works. */
    Schema.Literals(["done", "changed", "running", "refused", "denied", "disk_full"]),
  ),
});
export type FolderCopyReceived = typeof FolderCopyReceived.Type;

import {
  AGENTD_FOLDER_SYNC_MAX_BYTES,
  AGENTD_FOLDER_SYNC_MAX_FILES,
  AGENTD_FOLDER_SYNC_MAX_LISTED,
  AGENTD_FOLDER_SYNC_MAX_LISTED_CONFLICTS,
  AGENTD_FOLDER_SYNC_MAX_LISTED_SAVED,
  type AgentdFolderSync,
  type AgentdFolderSyncAnswerDeletionInput,
  type AgentdFolderSyncBroughtUpToDate,
  type AgentdFolderSyncCheck,
  type AgentdFolderSyncCheckInput,
  type AgentdFolderSyncDeletionAnswered,
  AgentdFolderSyncError,
  type AgentdFolderSyncEvent,
  type AgentdFolderSyncFolderInput,
  AgentdFolderSyncId,
  type AgentdFolderSyncRefusal,
  type AgentdFolderSyncSave,
  type AgentdFolderSyncStarted,
  type AgentdFolderSyncStartInput,
  type AgentdFolderSyncUndoInput,
  type AgentdFolderSyncUndone,
  type AgentdFolderSyncWaitReason,
} from "@t3tools/contracts/agentdFolderSync";
import { EnvironmentId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../../config.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import { forkParked } from "../../serverActivation.ts";
import { type FolderSyncStop, makeFolderCopyClient } from "./folderCopyClient.ts";
import { IsFolderCopy } from "./folderCopyLookup.ts";
import { makeFolderDisk } from "./folderDisk.ts";
import { folderRefusal } from "./folderPlace.ts";
import { makeFolderStore, type StoredFolder, type StoredSave } from "./folderStore.ts";
import * as FolderSyncAccess from "./FolderSyncAccess.ts";
import { makeFolderSyncRun, type OpenFolder } from "./folderSyncRun.ts";

/**
 * Keeps folders of this computer that aren't in Git in step with their copies in the person's
 * cloud workspace (core#2185). This server owns the state and reaches the workspace over its
 * one-way link; the workspace gets nothing it could reach this computer with.
 */
export class FolderSync extends Context.Service<
  FolderSync,
  {
    /** Whether a project's folder can be copied, and what would go. */
    readonly check: (
      input: AgentdFolderSyncCheckInput,
    ) => Effect.Effect<AgentdFolderSyncCheck, AgentdFolderSyncError>;
    /**
     * Copies a project's folder to a workspace, or finds the copy it has there. `localSessionId`:
     * the desktop app's own session on this computer, the only one that may link a workspace.
     */
    readonly start: (
      input: AgentdFolderSyncStartInput,
      localSessionId: string | null,
    ) => Effect.Effect<AgentdFolderSyncStarted, AgentdFolderSyncError>;
    /** Before a message: sends what changed here and saves what waits there. */
    readonly bringUpToDate: (
      input: AgentdFolderSyncFolderInput,
    ) => Effect.Effect<AgentdFolderSyncBroughtUpToDate, AgentdFolderSyncError>;
    /** The folders of the account signed in now, then each change. */
    readonly subscribe: Stream.Stream<AgentdFolderSyncEvent>;
    readonly undo: (
      input: AgentdFolderSyncUndoInput,
    ) => Effect.Effect<AgentdFolderSyncUndone, AgentdFolderSyncError>;
    readonly answerDeletion: (
      input: AgentdFolderSyncAnswerDeletionInput,
    ) => Effect.Effect<AgentdFolderSyncDeletionAnswered, AgentdFolderSyncError>;
    /** Ends the sync; both sides keep their files. */
    readonly forget: (
      input: AgentdFolderSyncFolderInput,
    ) => Effect.Effect<void, AgentdFolderSyncError>;
  }
>()("t3/agentd/folderSync/FolderSync") {}

/** How soon a folder that isn't in step is looked at again: less often the longer it stays so. */
export const FolderSyncPace = Context.Reference<{
  readonly first: Duration.Duration;
  readonly last: Duration.Duration;
  /** For what only the person can change, after which the folder is looked at anyway. */
  readonly rarely: Duration.Duration;
}>("t3/agentd/folderSync/FolderSyncPace", {
  defaultValue: () => ({
    first: Duration.seconds(10),
    last: Duration.minutes(2),
    rarely: Duration.minutes(10),
  }),
});
const RARELY: ReadonlySet<AgentdFolderSyncWaitReason> = new Set([
  "workspace_gone",
  "workspace_older",
  "copy_missing",
  "signed_out",
  "too_many_files",
  "too_large",
]);

const MESSAGES: Record<AgentdFolderSyncError["reason"], string> = {
  not_found: "This folder is no longer copied to a workspace. Reload the app and try again.",
  folder_refused: "This folder can’t be copied to a workspace.",
  signed_out: "Sign in to LibraOS on this computer to use a folder’s copy in a workspace.",
  not_this_computer: "Copy a folder to a workspace from the LibraOS Next app on this computer.",
  not_linked: "This computer isn’t connected to the workspace any more. Connect it again.",
  workspace_unreachable: "The workspace didn’t answer. Try again in a moment.",
  workspace_older: "The workspace runs an older LibraOS Next. Update it, then try again.",
  workspace_disk_full: "The workspace’s disk is full. Free some space there, then try again.",
  undo_expired: "The old versions of these files are no longer kept.",
  disk_full: "This computer’s disk is full. Free some space, then try again.",
  failed: "The folder couldn’t be brought in step with its copy. Try again.",
};

const fault = (reason: AgentdFolderSyncError["reason"], message = MESSAGES[reason]) =>
  new AgentdFolderSyncError({ reason, message });

const reasonOf = (reason: AgentdFolderSyncWaitReason): AgentdFolderSyncError["reason"] => {
  switch (reason) {
    case "workspace_unreachable":
    case "workspace_older":
    case "workspace_disk_full":
    case "disk_full":
    case "signed_out":
      return reason;
    case "workspace_gone":
      return "not_linked";
    default:
      return "failed";
  }
};
const fromStop = (error: FolderSyncStop) =>
  fault(reasonOf(error.reason), error.message || undefined);

/** For what changes the folder here. */
const fromChange = ({ reason }: { readonly reason: string }) =>
  fault(reason === "disk_full" ? "disk_full" : "failed");

const listed = <Item>(items: ReadonlyArray<Item>) => items.slice(0, AGENTD_FOLDER_SYNC_MAX_LISTED);

const statusOf = ({ status }: Pick<OpenFolder, "status">) =>
  status.state === "waiting" ? { ...status, files: listed(status.files) } : status;

const viewOfSave = (save: StoredSave): AgentdFolderSyncSave => {
  const totals = { new: 0, changed: 0, beside: 0, deleted: 0 };
  for (const { change } of save.files) totals[change] += 1;
  const conflicts = save.files.flatMap(({ path, of }) => (of === undefined ? [] : [{ path, of }]));
  return {
    saveId: save.saveId,
    savedAt: save.savedAt,
    turns: save.turns,
    files: save.files
      .slice(0, AGENTD_FOLDER_SYNC_MAX_LISTED_SAVED)
      .map(({ path, change, of }) => ({ path, change, ...(of === undefined ? {} : { of }) })),
    filesTotal: save.files.length,
    totals,
    ...(conflicts.length === 0
      ? {}
      : { conflicts: conflicts.slice(0, AGENTD_FOLDER_SYNC_MAX_LISTED_CONFLICTS) }),
    undo: save.state === "saved" || save.state === "writing" ? "available" : save.state,
  };
};

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const config = yield* ServerConfig.ServerConfig;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const access = yield* FolderSyncAccess.FolderSyncAccess;
  const disk = yield* makeFolderDisk(paths.join(config.stateDir, "folder-sync-held"));
  const store = yield* makeFolderStore;
  const client = yield* makeFolderCopyClient;
  const pace = yield* FolderSyncPace;

  const viewOf = ({ record, status, stays, staysThere }: OpenFolder): AgentdFolderSync => ({
    folderId: record.folderId,
    projectId: record.projectId,
    name: paths.basename(record.root),
    folder: record.root,
    workspace: record.workspace,
    copy:
      record.whole && record.copyProjectId !== null
        ? { environmentId: record.environmentId, projectId: record.copyProjectId }
        : null,
    status: statusOf({ status }),
    inStepAt: record.inStepAt,
    saves: record.saves
      .filter(({ undoes, state }) => undoes === undefined && state !== "writing")
      .map(viewOfSave),
    deletions: Object.entries(record.deletions).map(([path, { hash, turns }]) => ({
      path,
      turns,
      version: hash,
    })),
    stays: listed(stays),
    staysTotal: stays.length,
    staysThere: listed(staysThere),
    staysThereTotal: staysThere.length,
    notBack: { files: listed(Object.keys(record.owed)), turnRunning: record.running },
  });

  // Every folder ever copied here, also of accounts signed out. `signedIn` says whose are used.
  const folders = new Map<string, OpenFolder>();
  let signedIn: string | null = null;
  const inUse = (folder: OpenFolder | undefined): folder is OpenFolder =>
    folder !== undefined && folder.record.account === signedIn;
  const folderOf = Effect.fn("FolderSync.folderOf")(function* (folderId: string) {
    const folder = folders.get(folderId);
    if (!inUse(folder)) return yield* fault("not_found");
    return folder;
  });
  const events = yield* Effect.acquireRelease(
    PubSub.unbounded<AgentdFolderSyncEvent>(),
    PubSub.shutdown,
  );
  const allFolders = (): AgentdFolderSyncEvent => ({
    kind: "folders",
    folders: [...folders.values()].filter(inUse).map(viewOf),
  });
  const tell = (folder: OpenFolder, eventOf: () => AgentdFolderSyncEvent) =>
    Effect.suspend(() =>
      inUse(folder) && folders.get(folder.record.folderId) === folder
        ? PubSub.publish(events, eventOf())
        : Effect.void,
    ).pipe(Effect.asVoid);
  const run = yield* makeFolderSyncRun({
    disk,
    store,
    client,
    changed: (folder) => tell(folder, () => ({ kind: "folder", folder: viewOf(folder) })),
    moving: (folder) =>
      tell(folder, () => ({
        kind: "status",
        folderId: folder.record.folderId,
        status: statusOf(folder),
      })),
  });
  // By folder here, so two accounts' copies of one folder take turns too.
  const lock = yield* KeyedLock.make<string>();
  const alone = <A, E, R>(folder: OpenFolder, effect: Effect.Effect<A, E, R>) =>
    lock.withLock(folder.record.root, effect);
  /** The same, unless what it waited for forgot the folder or signed its account out. */
  const aloneStill = <A, E>(folder: OpenFolder, effect: Effect.Effect<A, E>) =>
    alone(folder, folderOf(folder.record.folderId).pipe(Effect.andThen(effect)));

  const watchers = yield* FiberMap.make<string>();
  /** Has a folder's watcher look now. */
  const wakes = new Map<string, Queue.Queue<void>>();
  const wake = (folder: OpenFolder) =>
    Effect.suspend(() => {
      const queue = wakes.get(folder.record.folderId);
      return queue === undefined ? Effect.void : Queue.offer(queue, undefined);
    }).pipe(Effect.asVoid);

  /** Waits until an agent there ended a turn, telling of one that began. */
  const turnEnded = Effect.fn("FolderSync.turnEnded")(
    function* (folder: OpenFolder) {
      let { seen } = folder;
      while (true) {
        const activity = yield* client.activity(folder.record, seen);
        if (activity.version === seen) continue;
        seen = activity.version;
        if (!activity.running) return;
        yield* aloneStill(folder, run.noteRunning(folder));
      }
    },
    (effect, folder) =>
      Effect.sync(() => void (folder.following = true)).pipe(
        Effect.andThen(effect),
        Effect.ignore,
        Effect.ensuring(Effect.sync(() => void (folder.following = false))),
      ),
  );

  /** Keeps a folder in step for as long as it is one of the account's: also after a restart. */
  const watch = Effect.fn("FolderSync.watch")(function* (
    folder: OpenFolder,
    woken: Queue.Dequeue<void>,
  ) {
    let retry = pace.first;
    while (true) {
      yield* aloneStill(folder, run.sync(folder, { quiet: true }));
      const { reached } = folder;
      const reason = folder.record.waiting?.reason;
      const settled = reached && (reason === undefined || reason === "turn_running");
      // A turn may end at any time, also one another device started.
      const pause = Effect.sleep(reason !== undefined && RARELY.has(reason) ? pace.rarely : retry);
      const looksAgain = settled
        ? turnEnded(folder)
        : reached
          ? Effect.race(pause, turnEnded(folder))
          : pause;
      retry = settled ? pace.first : Duration.min(Duration.times(retry, 2), pace.last);
      const asked = yield* Effect.race(
        looksAgain.pipe(Effect.as(false)),
        Queue.take(woken).pipe(Effect.as(true)),
      );
      if (asked) retry = pace.first;
    }
  });
  const startWatching = Effect.fn("FolderSync.startWatching")(function* (folder: OpenFolder) {
    const { folderId, whole } = folder.record;
    if (!whole || !inUse(folder) || (yield* FiberMap.has(watchers, folderId))) return;
    const queue = yield* Queue.sliding<void>(1);
    wakes.set(folderId, queue);
    yield* FiberMap.run(watchers, folderId, watch(folder, queue).pipe(Effect.ignore));
  });

  /** Goes on with the folders of whoever is signed in now, and leaves every other one alone. */
  const followAccount = Effect.gen(function* () {
    const account = yield* access.account;
    if (account !== signedIn) yield* FiberMap.clear(watchers);
    signedIn = account;
    yield* PubSub.publish(events, allFolders());
    yield* Effect.forEach([...folders.values()].filter(inUse), startWatching, { discard: true });
  });

  for (const record of yield* store.load)
    folders.set(record.folderId, {
      record,
      status:
        record.waiting !== null
          ? { state: "waiting", ...record.waiting }
          : Object.keys(record.owed).length === 0
            ? { state: "in_step" }
            : // It stopped on the way, and the first look goes on with that.
              { state: "syncing", step: "checking", files: 0, filesDone: 0 },
      stays: [],
      staysThere: [],
      seen: null,
      reached: false,
      following: false,
    });
  signedIn = yield* access.account;
  const accountChanged = yield* access.accountChanges;
  yield* forkParked(
    // The person's own files, so also those of an account that isn't signed in.
    Effect.forEach([...folders.values()], (folder) => alone(folder, run.giveBack(folder)), {
      discard: true,
    }).pipe(
      Effect.andThen(followAccount),
      Effect.andThen(Effect.forever(accountChanged.pipe(Effect.andThen(followAccount)))),
    ),
  );

  yield* forkParked(
    disk.held.mind(lock.withLock, (root) =>
      Effect.forEach(
        [...folders.values()].filter(({ record }) => record.root === root),
        wake,
        { discard: true },
      ),
    ),
  );

  const rootOfProject = Effect.fn("FolderSync.rootOfProject")(function* (projectId: ProjectId) {
    const project = yield* projects.get(projectId).pipe(
      Effect.map(Option.getOrUndefined),
      Effect.orElseSucceed(() => undefined),
    );
    if (project === undefined)
      return yield* fault("not_found", "This project is no longer on this computer.");
    const name = paths.basename(project.workspaceRoot);
    const root = yield* fs.realPath(project.workspaceRoot).pipe(Effect.orElseSucceed(() => null));
    return { name, root };
  });

  /** Looks at a folder's size and place, and stops at the limits: it can be a whole disk. */
  const inspect = Effect.fn("FolderSync.inspect")(function* (root: string | null) {
    const refused = (refusal: AgentdFolderSyncRefusal) => ({ refusal }) as const;
    if (root === null) return refused("missing");
    const info = yield* fs.stat(root).pipe(Effect.option);
    if (Option.isNone(info) || info.value.type !== "Directory") return refused("missing");
    const place = yield* folderRefusal(root).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, paths),
      Effect.provideService(ServerConfig.ServerConfig, config),
    );
    if (place !== null) return refused(place);
    const scan = yield* disk
      .scan(
        root,
        { maxFiles: AGENTD_FOLDER_SYNC_MAX_FILES, maxBytes: AGENTD_FOLDER_SYNC_MAX_BYTES },
        false,
      )
      .pipe(Effect.orElseSucceed(() => "unreadable" as const));
    return typeof scan === "string" ? refused(scan) : { refusal: null, scan };
  });

  const check: FolderSync["Service"]["check"] = Effect.fn("FolderSync.check")(function* ({
    projectId,
  }) {
    const { name, root } = yield* rootOfProject(projectId);
    const looked = yield* inspect(root);
    if (looked.refusal !== null) return { allowed: false, name, refusal: looked.refusal };
    const { files, bytes, stays } = looked.scan;
    return {
      allowed: true,
      name,
      files: files.size,
      bytes,
      stays: listed(stays),
      staysTotal: stays.length,
    };
  });

  const newFolder = Effect.fn("FolderSync.newFolder")(function* (
    given: Pick<StoredFolder, "account" | "projectId" | "root" | "workspace" | "environmentId">,
  ) {
    return {
      record: {
        ...given,
        version: 1,
        folderId: AgentdFolderSyncId.make(yield* random.uuidV4()),
        rootId: yield* run.rootIdOf(given.root).pipe(Effect.mapError(fromStop)),
        copy: yield* random.uuidV4(),
        copyProjectId: null,
        whole: false,
        base: {},
        baseFolders: [],
        ended: [],
        running: false,
        owed: {},
        deletions: {},
        saves: [],
        // Until the first copy is through: a start that was cut short is tried again by hand.
        waiting: { reason: "failed", files: [], since: yield* DateTime.now },
        inStepAt: null,
      },
      status: { state: "syncing", step: "checking", files: 0, filesDone: 0 },
      stays: [],
      staysThere: [],
      seen: null,
      reached: false,
      following: false,
    } satisfies OpenFolder;
  });

  const start: FolderSync["Service"]["start"] = Effect.fn("FolderSync.start")(function* (
    { projectId, workspace },
    localSessionId,
  ) {
    if (localSessionId === null) return yield* fault("not_this_computer");
    const account = yield* access.account;
    if (account === null) return yield* fault("signed_out");
    const refused = (refusal: AgentdFolderSyncRefusal) =>
      new AgentdFolderSyncError({
        reason: "folder_refused",
        message: MESSAGES.folder_refused,
        refusal,
      });
    const { root } = yield* rootOfProject(projectId);
    if (root === null) return yield* refused("missing");
    const copiesOf = () =>
      [...folders.values()].filter(
        ({ record }) => record.account === account && record.root === root,
      );
    const looked = yield* inspect(root);
    // A copy grows as people work in it; only the first one has the limits.
    if (looked.refusal !== null && !copiesOf().some(({ record }) => record.whole))
      return yield* refused(looked.refusal);
    const environmentId = EnvironmentId.make(
      yield* access
        .link(workspace)
        .pipe(
          Effect.mapError(({ reason, message }) =>
            fault(reason === "unreachable" ? "workspace_unreachable" : "not_linked", message),
          ),
        ),
    );
    if (account !== signedIn) yield* followAccount;
    return yield* lock.withLock(
      root,
      Effect.gen(function* () {
        const known = copiesOf().find(({ record }) => record.environmentId === environmentId);
        if (looked.refusal !== null && known?.record.whole !== true)
          return yield* refused(looked.refusal);
        const folder =
          known ?? (yield* newFolder({ account, projectId, root, workspace, environmentId }));
        const storing = <A, R>(effect: Effect.Effect<A, { readonly reason: string }, R>) =>
          effect.pipe(
            Effect.mapError(({ reason }) => fault(reason === "disk_full" ? "disk_full" : "failed")),
          );
        folders.set(folder.record.folderId, folder);
        // The copy's id is stored before it is asked for, so a lost answer finds the same one.
        yield* storing(run.commit(folder, { projectId, workspace }));
        const opened = yield* client.open(folder.record, paths.basename(root)).pipe(
          Effect.tapError(({ reason }) => run.waitFor(folder, reason, [])),
          Effect.mapError(fromStop),
        );
        // What was last in step is gone with the copy before it.
        const anew = opened.created
          ? { base: {}, baseFolders: [], ended: [], deletions: {}, owed: {}, whole: false }
          : {};
        yield* storing(run.commit(folder, { ...anew, copyProjectId: opened.projectId }));
        if (!folder.record.whole) {
          const { through } = yield* run.sync(folder, { quiet: false });
          if (!through) return yield* fault(reasonOf(folder.record.waiting?.reason ?? "failed"));
          yield* storing(run.commit(folder, { whole: true }));
        }
        yield* startWatching(folder);
        yield* wake(folder);
        return { folderId: folder.record.folderId, environmentId, projectId: opened.projectId };
      }),
    );
  });

  const undo: FolderSync["Service"]["undo"] = Effect.fn("FolderSync.undo")(function* (input) {
    const folder = yield* folderOf(input.folderId);
    const result = yield* aloneStill(
      folder,
      run.undo(folder, input).pipe(Effect.mapError(fromChange)),
    );
    switch (result.kind) {
      // The folder is copied all the same: only the newest saves are kept.
      case "not_found":
      case "expired":
        return yield* fault("undo_expired");
      case "asks":
        return result;
      case "undone": {
        // The copy gets the old versions too.
        yield* wake(folder);
        if (result.full) return yield* fault("disk_full");
        const { kind, files, left, waiting } = result;
        return { kind, files, left, waiting };
      }
    }
  });

  const isFolderCopy: typeof IsFolderCopy.Service = Effect.fn("FolderSync.isFolderCopy")(
    ({ projectId, environmentId, copyProjectId }) =>
      Effect.sync(() =>
        [...folders.values()].some(
          (folder) =>
            inUse(folder) &&
            folder.record.whole &&
            folder.record.projectId === projectId &&
            folder.record.environmentId === environmentId &&
            folder.record.copyProjectId === copyProjectId,
        ),
      ),
  );

  const service = FolderSync.of({
    check,
    start,
    bringUpToDate: Effect.fn("FolderSync.bringUpToDate")(function* ({ folderId }) {
      const folder = yield* folderOf(folderId);
      const { sent } = yield* aloneStill(folder, run.sync(folder, { quiet: false }));
      // The workspace may just have woken: the end of the turn this message starts is heard then.
      // And what waits is tried again, which a watcher that only waits for a turn wouldn't do.
      const { waiting } = folder.record;
      if (!folder.following || (waiting !== null && waiting.reason !== "turn_running"))
        yield* wake(folder);
      return { ready: sent, folder: viewOf(folder) };
    }),
    subscribe: Stream.unwrap(
      PubSub.subscribe(events).pipe(
        Effect.map((subscription) =>
          Stream.concat(Stream.sync(allFolders), Stream.fromSubscription(subscription)),
        ),
      ),
    ),
    undo,
    answerDeletion: Effect.fn("FolderSync.answerDeletion")(function* ({ folderId, ...answer }) {
      const folder = yield* folderOf(folderId);
      const answered = yield* aloneStill(
        folder,
        run.answerDeletion(folder, answer).pipe(Effect.mapError(fromChange)),
      );
      yield* wake(folder);
      return answered;
    }),
    forget: Effect.fn("FolderSync.forget")(function* ({ folderId }) {
      const folder = yield* folderOf(folderId);
      // Its watcher may hold the lock for as long as a sync takes.
      yield* FiberMap.remove(watchers, folderId);
      yield* aloneStill(
        folder,
        store.forget(folderId).pipe(
          Effect.mapError(() => fault("failed")),
          Effect.andThen(
            Effect.sync(() => {
              folders.delete(folderId);
              wakes.delete(folderId);
            }),
          ),
          Effect.andThen(PubSub.publish(events, { kind: "forgotten", folderId })),
          Effect.uninterruptible,
        ),
      );
    }),
  });
  return Context.make(FolderSync, service).pipe(Context.add(IsFolderCopy, isFolderCopy));
});

export const layer = Layer.effectContext(make);

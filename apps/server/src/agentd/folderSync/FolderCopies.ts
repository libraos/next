import {
  AGENTD_FOLDER_SYNC_MAX_BYTES,
  type AgentdFolderSyncTurn,
  type FolderCopyActivity,
  type FolderCopyChange,
  type FolderCopyFile,
  type FolderCopyManifest,
  type FolderCopyOpened,
  type FolderCopyOpenInput,
  type FolderCopyReceived,
} from "@t3tools/contracts/agentdFolderSync";
import { CommandId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../config.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import { ACTIVE_RUN_STATUSES } from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import { forkParked } from "../../serverActivation.ts";
import { makeFolderDisk, MAX_COMPARED_FILES } from "./folderDisk.ts";
import type { Frame } from "./folderFrames.ts";
import { isPortableName, staysOfName } from "./folderNames.ts";
import { isDiskFull } from "./folderStore.ts";

export class FolderCopyError extends Schema.TaggedError<FolderCopyError>()("FolderCopyError", {
  reason: Schema.Literals(["copy_missing", "disk_full", "too_many_files", "failed"]),
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/** How long a request for a change of activity is held. The relay's own check is no shorter. */
const ACTIVITY_WAIT = Duration.seconds(45);
/** For a change no event told of. */
const ACTIVITY_RECHECK = Duration.seconds(10);

/** Threads whose last turn is named; one that ended longer ago was seen long since. */
const MAX_ENDED = 50;

/**
 * The workspace's side of a copied folder (core#2185): what a computer linked to this server asks
 * of the copy it made here. Nothing here reaches back to that computer, and nothing takes a path
 * outside the one folder a copy's id names.
 */
export class FolderCopies extends Context.Service<
  FolderCopies,
  {
    /** Makes the copy's folder and its project, or finds both. */
    readonly open: (input: FolderCopyOpenInput) => Effect.Effect<FolderCopyOpened, FolderCopyError>;
    readonly manifest: (copy: string) => Effect.Effect<FolderCopyManifest, FolderCopyError>;
    /** The asked files that still have the content asked for; a changed one is left out. */
    readonly read: (
      copy: string,
      files: ReadonlyArray<FolderCopyFile>,
    ) => Effect.Effect<ReadonlyArray<Frame<FolderCopyFile>>, FolderCopyError>;
    readonly receive: (
      copy: string,
      changes: ReadonlyArray<Frame<FolderCopyChange>>,
    ) => Effect.Effect<FolderCopyReceived, FolderCopyError>;
    /** What the copy's agents do, once it isn't `seen` any more or after a while. */
    readonly activity: (
      copy: string,
      seen: string | null,
    ) => Effect.Effect<FolderCopyActivity, FolderCopyError>;
  }
>()("t3/agentd/folderSync/FolderCopies") {}

const failed = (cause: unknown) => new FolderCopyError({ reason: "failed", cause });
const notMade = (cause: PlatformError.PlatformError) =>
  new FolderCopyError({ reason: isDiskFull(cause) ? "disk_full" : "failed", cause });

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const config = yield* ServerConfig.ServerConfig;
  const projects = yield* ProjectService.ProjectService;
  const sink = yield* EventSink.EventSinkV2;
  const disk = yield* makeFolderDisk(paths.join(config.stateDir, "folder-copies-held"));
  // A request whose connection was lost can still be at work when the next one comes.
  const lock = yield* KeyedLock.make<string>();

  const holderOf = (copy: string) => paths.join(config.baseDir, "folders", copy);
  /** Names a copy's folder: what else an agent puts beside it is none of the copy. */
  const nameFile = (copy: string) => paths.join(config.stateDir, "folder-copies", copy);

  const rootNamed = (copy: string) =>
    fs.readFileString(nameFile(copy)).pipe(
      Effect.map((name) => paths.join(holderOf(copy), name)),
      Effect.orElseSucceed(() => null),
    );
  const isThere = (root: string) =>
    fs.lstat(root).pipe(
      Effect.map(({ type }) => type === "Directory"),
      Effect.orElseSucceed(() => false),
    );
  const rootOf = Effect.fn("FolderCopies.rootOf")(function* (copy: string) {
    const root = yield* rootNamed(copy);
    if (root === null || !(yield* isThere(root)))
      return yield* new FolderCopyError({ reason: "copy_missing" });
    return root;
  });

  const projectAt = (root: string) =>
    projects.getByWorkspaceRoot(root).pipe(Effect.mapError(failed));

  const open: FolderCopies["Service"]["open"] = Effect.fn("FolderCopies.open")(function* ({
    copy,
    name,
  }) {
    const named = yield* rootNamed(copy);
    const folder = isPortableName(name) && staysOfName(name) === undefined ? name : "Folder";
    const root = named ?? paths.join(holderOf(copy), folder);
    if (named === null)
      yield* writeFileStringAtomically({ filePath: nameFile(copy), contents: folder }).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, paths),
        Effect.mapError(notMade),
      );
    const created = !(yield* isThere(root));
    if (created) yield* fs.makeDirectory(root, { recursive: true }).pipe(Effect.mapError(notMade));
    const project = yield* projectAt(root);
    if (Option.isSome(project)) return { projectId: project.value.id, created };
    const id = yield* random.uuidV4();
    const made = yield* projects
      .create({
        commandId: CommandId.make(`folder-copy:${copy}:${id}`),
        projectId: ProjectId.make(id),
        title: paths.basename(root),
        workspaceRoot: root,
      })
      .pipe(Effect.mapError(failed));
    return { projectId: made.id, created };
  });

  const activityOf = Effect.fn("FolderCopies.activityOf")(function* (projectId: ProjectId | null) {
    // A background subagent goes on writing after its turn; a server it started may never end.
    const [working] = yield* sql<{ readonly running: number }>`
        SELECT EXISTS(
          SELECT 1 FROM orchestration_v2_projection_threads AS thread
          JOIN orchestration_v2_projection_runs AS run ON run.thread_id = thread.thread_id
          WHERE thread.project_id = ${projectId} AND run.status IN ${sql.in(ACTIVE_RUN_STATUSES)}
        ) OR EXISTS(
          SELECT 1 FROM orchestration_v2_projection_threads AS thread
          JOIN orchestration_v2_projection_provider_threads AS provider
            ON provider.thread_id = thread.thread_id
          JOIN json_each(provider.payload_json, '$.pendingBackgroundTasks') AS task
          WHERE thread.project_id = ${projectId}
            AND json_extract(task.value, '$.kind') = 'subagent'
        ) AS running
      `;
    const ended = yield* sql<{ readonly thread_id: string; readonly run_id: string }>`
        SELECT run.thread_id, run.run_id FROM orchestration_v2_projection_threads AS thread
        JOIN orchestration_v2_projection_runs AS run ON run.thread_id = thread.thread_id
        WHERE thread.project_id = ${projectId} AND run.completed_at IS NOT NULL
          AND run.ordinal = (
            SELECT max(ordinal) FROM orchestration_v2_projection_runs
            WHERE thread_id = thread.thread_id AND completed_at IS NOT NULL
          )
        ORDER BY run.completed_at DESC, run.run_id LIMIT ${MAX_ENDED}
      `;
    const activity = {
      running: working?.running !== 0,
      ended: ended
        .map((row): AgentdFolderSyncTurn => ({
          threadId: ThreadId.make(row.thread_id),
          runId: RunId.make(row.run_id),
        }))
        .toReversed(),
    };
    const version = yield* disk.hashOf(
      new TextEncoder().encode(
        [activity.running, ...activity.ended.map(({ runId }) => runId)].join("\n"),
      ),
    );
    return { version, ...activity } satisfies FolderCopyActivity;
  }, Effect.mapError(failed));
  const projectIdAt = (root: string) =>
    projectAt(root).pipe(Effect.map((project) => Option.getOrNull(project)?.id ?? null));

  const activity: FolderCopies["Service"]["activity"] = Effect.fn("FolderCopies.activity")(
    function* (copy, seen) {
      const root = yield* rootOf(copy);
      const now = projectIdAt(root).pipe(Effect.flatMap(activityOf));
      // Before the look, so nothing that happens meanwhile is missed.
      const afterSequence = yield* sink.latestSequence().pipe(Effect.mapError(failed));
      const first = yield* now;
      if (first.version !== seen) return first;
      const events = sink.stream({ afterSequence }).pipe(
        Stream.map(({ event }) => event),
        Stream.filter(
          ({ type }) =>
            type === "run.created" ||
            type === "run.updated" ||
            type === "provider-thread.updated" ||
            type === "thread.created",
        ),
        Stream.map(() => undefined),
        Stream.mapError(failed),
      );
      return yield* events.pipe(
        Stream.merge(Stream.tick(ACTIVITY_RECHECK)),
        Stream.mapEffect(() => now),
        Stream.filter(({ version }) => version !== seen),
        Stream.runHead,
        Effect.timeoutOption(ACTIVITY_WAIT),
        Effect.map((changed) => Option.getOrElse(Option.flatten(changed), () => first)),
      );
    },
  );

  const manifest: FolderCopies["Service"]["manifest"] = Effect.fn("FolderCopies.manifest")(
    function* (copy) {
      const root = yield* rootOf(copy);
      const projectId = yield* projectIdAt(root);
      const before = yield* activityOf(projectId);
      const scan = yield* disk
        .scan(root, { maxFiles: MAX_COMPARED_FILES, clearPartials: true })
        .pipe(Effect.mapError((cause) => new FolderCopyError({ reason: "copy_missing", cause })));
      if (typeof scan === "string") return yield* new FolderCopyError({ reason: "too_many_files" });
      const after = yield* activityOf(projectId);
      return {
        // A turn that came and went while the files were read could have changed any of them. No
        // version is like this one, so the next question for a change is answered at once.
        activity:
          after.version === before.version ? after : { ...after, version: "", running: true },
        files: [...scan.files.values()],
        emptyFolders: scan.emptyFolders,
        stays: scan.stays,
        busy: [...scan.unread].flatMap(([path, reason]) =>
          reason === "open" || reason === "changed" ? [path] : [],
        ),
      };
    },
  );

  // What comes back is a new file of the copy, which the computer's next question finds.
  yield* forkParked(
    disk.held.mind(
      (root, look) => lock.withLock(paths.basename(paths.dirname(root)), look),
      () => Effect.void,
    ),
  );

  return FolderCopies.of({
    open: Effect.fn("FolderCopies.openAlone")((input) => lock.withLock(input.copy, open(input))),
    activity,
    manifest: Effect.fn("FolderCopies.manifestAlone")((copy) =>
      lock.withLock(copy, manifest(copy)),
    ),
    read: Effect.fn("FolderCopies.read")(function* (copy, files) {
      const root = yield* rootOf(copy);
      const frames: Array<Frame<FolderCopyFile>> = [];
      let bytes = 0;
      for (const head of files) {
        bytes += head.size;
        // The first is always answered: a body holds any one file.
        if (frames.length > 0 && bytes > AGENTD_FOLDER_SYNC_MAX_BYTES) break;
        const content = yield* disk.read(root, head.path, head.hash).pipe(Effect.option);
        if (Option.isSome(content) && content.value.length === head.size)
          frames.push({ head, bytes: content.value });
      }
      return frames;
    }),
    receive: Effect.fn("FolderCopies.receive")(
      function* (copy, changes) {
        const root = yield* rootOf(copy);
        const projectId = yield* projectIdAt(root);
        const results: Array<FolderCopyReceived["results"][number]> = [];
        for (const { head, bytes } of changes) {
          // An agent that started since would be writing in the same files.
          if ((yield* activityOf(projectId)).running) {
            results.push("running");
            continue;
          }
          const made =
            head.kind === "write"
              ? disk.write(root, { ...head, bytes })
              : head.kind === "delete"
                ? disk.remove(root, head.path, head.expected)
                : disk.makeFolder(root, head.path);
          results.push(
            yield* made.pipe(
              Effect.as("done" as const),
              Effect.catchTags({
                FolderDiskError: ({ reason }) =>
                  Effect.succeed(reason === "open" ? ("denied" as const) : reason),
              }),
            ),
          );
        }
        return { results };
      },
      (effect, copy) => lock.withLock(copy, effect),
    ),
  });
});

export const layer = Layer.effect(FolderCopies, make);

import { CheckpointRef } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";

import type { CheckpointStoreError } from "./Errors.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import type {
  VcsCaptureCheckpointInput,
  VcsCheckpointOps,
  VcsCheckpointRange,
  VcsPreparedRestore,
  VcsPrepareRestoreInput,
} from "../vcs/VcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";

export type CaptureCheckpointInput = VcsCaptureCheckpointInput;

export type CheckpointRange = VcsCheckpointRange;

export const CHECKPOINT_REFS_PREFIX = "refs/agentd-desktop/orchestration-v2/checkpoints/";
const LEGACY_CHECKPOINT_REFS_PREFIX = "refs/t3/orchestration-v2/checkpoints/";

/** T3 Code's name for a checkpoint ref; repositories may still hold checkpoints under it. */
export const legacyCheckpointRef = (ref: string): CheckpointRef | null =>
  ref.startsWith(CHECKPOINT_REFS_PREFIX)
    ? CheckpointRef.make(LEGACY_CHECKPOINT_REFS_PREFIX + ref.slice(CHECKPOINT_REFS_PREFIX.length))
    : null;

export interface CaptureHeadCheckpointInput {
  readonly cwd: string;
  readonly checkpointRef: CheckpointRef;
  /** A commit `resolveCleanHead` returned for this folder. */
  readonly head: string;
  /**
   * When the folder was seen clean, in epoch seconds, if that was earlier than now. Commits made
   * after a checkpoint count as the turn's own work, so a late snapshot must not postdate them.
   */
  readonly seenAt?: number;
}

export interface RestoreCheckpointInput {
  readonly cwd: string;
  readonly checkpointRef: CheckpointRef;
  readonly fallbackToHead?: boolean;
  /** Folders below `cwd` the restore leaves as they are, as in a capture. */
  readonly excludePaths?: ReadonlyArray<string>;
  /** Checkpoint ref just captured from the workspace under the same lock, for diff-based restore. */
  readonly currentCheckpointRef?: CheckpointRef;
  /** Read-only workspace probe collected under the same lock by `prepareRestore`. */
  readonly prepared?: VcsPreparedRestore;
}

export interface DiffCheckpointsInput {
  readonly cwd: string;
  readonly fromCheckpointRef: CheckpointRef;
  readonly toCheckpointRef: CheckpointRef;
  readonly fallbackFromToHead?: boolean;
  readonly ignoreWhitespace: boolean;
  readonly format?: "patch" | "numstat";
  /** Maximum bytes collected from the diff command. */
  readonly maxOutputBytes?: number;
  /** Limits the diff to these exact paths. An empty list yields an empty diff. */
  readonly filePaths?: ReadonlyArray<string>;
  /** Folders below `cwd` left out of the diff, as in a capture. */
  readonly excludePaths?: ReadonlyArray<string>;
  /** The refs' range as their capture returned it; the refs are then not read. */
  readonly range?: VcsCheckpointRange;
}

export interface ListAuthoredPathsInput {
  readonly cwd: string;
  readonly fromCheckpointRef: CheckpointRef;
  readonly toCheckpointRef: CheckpointRef;
  /** The refs' range as their capture returned it; the refs are then not read. */
  readonly range?: VcsCheckpointRange;
}

export interface DeleteCheckpointRefsInput {
  readonly cwd: string;
  readonly checkpointRefs: ReadonlyArray<CheckpointRef>;
}

export class CheckpointStore extends Context.Service<
  CheckpointStore,
  {
    readonly isGitRepository: (cwd: string) => Effect.Effect<boolean, CheckpointStoreError>;

    readonly prepareProjectCheckpoint: (
      cwd: string,
    ) => Effect.Effect<void, never, ProjectStore.ProjectStoreV2>;

    /** The range from `previousCheckpointRef`, or null when there is none to compare with. */
    readonly captureCheckpoint: (
      input: CaptureCheckpointInput,
    ) => Effect.Effect<VcsCheckpointRange | null, CheckpointStoreError>;

    /**
     * HEAD's commit when the folder matches it exactly: nothing staged, modified or untracked.
     * Null otherwise. One status, where a capture stages the whole worktree.
     */
    readonly resolveCleanHead: (cwd: string) => Effect.Effect<string | null, CheckpointStoreError>;

    /** Snapshots a folder that was clean at `head` from that commit, without reading its files. */
    readonly captureHeadCheckpoint: (
      input: CaptureHeadCheckpointInput,
    ) => Effect.Effect<void, CheckpointStoreError>;

    readonly hasCheckpointRef: (
      input: Omit<RestoreCheckpointInput, "fallbackToHead">,
    ) => Effect.Effect<boolean, CheckpointStoreError>;

    readonly copyCheckpointRef: VcsCheckpointOps["copyCheckpointRef"];

    readonly copyCheckpointRefIfUnchanged: VcsCheckpointOps["copyCheckpointRefIfUnchanged"];

    readonly prepareRestore: (
      input: VcsPrepareRestoreInput,
    ) => Effect.Effect<VcsPreparedRestore | undefined>;

    readonly restoreCheckpoint: (
      input: RestoreCheckpointInput,
    ) => Effect.Effect<boolean, CheckpointStoreError>;

    readonly saveIndex: VcsCheckpointOps["saveIndex"];

    readonly diffCheckpoints: (
      input: DiffCheckpointsInput,
    ) => Effect.Effect<string, CheckpointStoreError>;

    /** Null means HEAD is unchanged or unrecorded; all changed paths then belong to the turn. */
    readonly listAuthoredPaths: (
      input: ListAuthoredPathsInput,
    ) => Effect.Effect<ReadonlySet<string> | null, CheckpointStoreError>;

    readonly deleteCheckpointRefs: (
      input: DeleteCheckpointRefsInput,
    ) => Effect.Effect<void, CheckpointStoreError>;
  }
>()("t3/checkpointing/CheckpointStore") {}

type Driver = VcsDriverRegistry.VcsDriverHandle["driver"];

/** @public */
export const make = Effect.gen(function* () {
  const vcsRegistry = yield* VcsDriverRegistry.VcsDriverRegistry;
  const preparationPermit = yield* Semaphore.make(1);

  const prepareProjectCheckpoint = Effect.fn("CheckpointStore.prepareProjectCheckpoint")(
    function* (cwd: string) {
      // Hydrating a project can discover folders and persist changes for an unsent draft.
      const projects = yield* ProjectStore.ProjectStoreV2;
      const project = yield* projects.findActiveByWorkspaceRoot(cwd);
      if (Option.isNone(project)) return;
      const root = project.value.workspaceRoot;
      const handle = yield* vcsRegistry.detect({ cwd: root });
      yield* handle?.driver.checkpoints.prepareCheckpoint?.(root) ?? Effect.void;
    },
    (effect) =>
      effect.pipe(
        Effect.provideService(VcsProcess.CheckpointPreparation, true),
        Effect.timeout("3 seconds"),
        preparationPermit.withPermitsIfAvailable(1),
        Effect.ignore,
      ),
  );

  const resolveDriver = Effect.fn("CheckpointStore.resolveDriver")(function* (cwd: string) {
    const { driver } = yield* vcsRegistry.resolve({ cwd });
    return driver satisfies { readonly checkpoints: VcsCheckpointOps };
  });

  // Nothing writes legacy refs any more, so a folder found without them stays without them.
  const legacyFolders = new Map<string, boolean>();
  const hasLegacyRefs = Effect.fn("CheckpointStore.hasLegacyRefs")(function* (
    driver: Driver,
    cwd: string,
  ) {
    const known = legacyFolders.get(cwd);
    if (known !== undefined) return known;
    const result = yield* driver.execute({
      operation: "CheckpointStore.hasLegacyRefs",
      cwd,
      args: ["for-each-ref", "--count=1", "--format=%(refname)", LEGACY_CHECKPOINT_REFS_PREFIX],
    });
    const found = result.stdout.trim() !== "";
    legacyFolders.set(cwd, found);
    return found;
  });

  /** The name a checkpoint is stored under: the legacy one when only that exists. */
  const storedRef = Effect.fn("CheckpointStore.storedRef")(function* (
    driver: Driver,
    cwd: string,
    checkpointRef: CheckpointRef,
  ) {
    const legacy = legacyCheckpointRef(checkpointRef);
    if (legacy === null || !(yield* hasLegacyRefs(driver, cwd))) return checkpointRef;
    const result = yield* driver.execute({
      operation: "CheckpointStore.storedRef",
      cwd,
      args: ["for-each-ref", "--format=%(refname)", checkpointRef, legacy],
    });
    const found = new Set(result.stdout.split("\n"));
    return !found.has(checkpointRef) && found.has(legacy) ? legacy : checkpointRef;
  });

  // The registry reads an unreadable repository as none; ask Git again so that fails here.
  const isGitRepository: CheckpointStore["Service"]["isGitRepository"] = Effect.fn(
    "CheckpointStore.isGitRepository",
  )(function* (cwd) {
    if ((yield* vcsRegistry.detect({ cwd, requestedKind: "git" })) !== null) return true;
    const git = yield* vcsRegistry.get("git");
    return (yield* git.detectRepository(cwd)) !== null;
  });

  const captureCheckpoint: CheckpointStore["Service"]["captureCheckpoint"] = Effect.fn(
    "captureCheckpoint",
  )(function* (input) {
    const driver = yield* resolveDriver(input.cwd);
    const checkpoints = driver.checkpoints;
    return yield* checkpoints.captureCheckpoint(
      input.previousCheckpointRef === undefined
        ? input
        : {
            ...input,
            previousCheckpointRef: yield* storedRef(driver, input.cwd, input.previousCheckpointRef),
          },
    );
  });

  const resolveCleanHead: CheckpointStore["Service"]["resolveCleanHead"] = Effect.fn(
    "CheckpointStore.resolveCleanHead",
  )(function* (cwd) {
    const checkpoints = (yield* resolveDriver(cwd)).checkpoints;
    return yield* checkpoints.resolveCleanHead(cwd);
  });

  const captureHeadCheckpoint: CheckpointStore["Service"]["captureHeadCheckpoint"] = Effect.fn(
    "CheckpointStore.captureHeadCheckpoint",
  )(function* (input) {
    const driver = yield* resolveDriver(input.cwd);
    const checkpoints = driver.checkpoints;
    return yield* checkpoints.captureHeadCheckpoint(input);
  });

  const hasCheckpointRef: CheckpointStore["Service"]["hasCheckpointRef"] = Effect.fn(
    "hasCheckpointRef",
  )(function* (input) {
    const driver = yield* resolveDriver(input.cwd);
    const checkpoints = driver.checkpoints;
    return yield* checkpoints.hasCheckpointRef({
      ...input,
      checkpointRef: yield* storedRef(driver, input.cwd, input.checkpointRef),
    });
  });

  const copyCheckpointRef: CheckpointStore["Service"]["copyCheckpointRef"] = Effect.fn(
    "CheckpointStore.copyCheckpointRef",
  )(function* (input) {
    const driver = yield* resolveDriver(input.cwd);
    const checkpoints = driver.checkpoints;
    return yield* checkpoints.copyCheckpointRef({
      ...input,
      fromCheckpointRef: yield* storedRef(driver, input.cwd, input.fromCheckpointRef),
    });
  });

  const copyCheckpointRefIfUnchanged: CheckpointStore["Service"]["copyCheckpointRefIfUnchanged"] =
    Effect.fn("CheckpointStore.copyCheckpointRefIfUnchanged")(function* (input) {
      const driver = yield* resolveDriver(input.cwd);
      return yield* driver.checkpoints.copyCheckpointRefIfUnchanged({
        ...input,
        fromCheckpointRef: yield* storedRef(driver, input.cwd, input.fromCheckpointRef),
      });
    });

  const prepareRestore: CheckpointStore["Service"]["prepareRestore"] = Effect.fn(
    "CheckpointStore.prepareRestore",
  )(
    function* (input) {
      const driver = yield* resolveDriver(input.cwd);
      return driver.checkpoints.prepareRestore === undefined
        ? undefined
        : yield* driver.checkpoints.prepareRestore({
            ...input,
            checkpointRef: yield* storedRef(driver, input.cwd, input.checkpointRef),
          });
    },
    (effect) => effect.pipe(Effect.orElseSucceed(() => undefined)),
  );

  const restoreCheckpoint: CheckpointStore["Service"]["restoreCheckpoint"] = Effect.fn(
    "restoreCheckpoint",
  )(function* (input) {
    const driver = yield* resolveDriver(input.cwd);
    const checkpoints = driver.checkpoints;
    return yield* checkpoints.restoreCheckpoint({
      ...input,
      checkpointRef: yield* storedRef(driver, input.cwd, input.checkpointRef),
    });
  });

  const saveIndex: CheckpointStore["Service"]["saveIndex"] = Effect.fn("CheckpointStore.saveIndex")(
    function* (cwd) {
      const driver = yield* resolveDriver(cwd);
      return yield* driver.checkpoints.saveIndex(cwd);
    },
    Effect.orElseSucceed(() => Effect.void),
  );

  const diffCheckpoints: CheckpointStore["Service"]["diffCheckpoints"] = Effect.fn(
    "diffCheckpoints",
  )(function* (input) {
    const driver = yield* resolveDriver(input.cwd);
    const checkpoints = driver.checkpoints;
    return yield* checkpoints.diffCheckpoints({
      ...input,
      fromCheckpointRef: yield* storedRef(driver, input.cwd, input.fromCheckpointRef),
      toCheckpointRef: yield* storedRef(driver, input.cwd, input.toCheckpointRef),
    });
  });

  const listAuthoredPaths: CheckpointStore["Service"]["listAuthoredPaths"] = Effect.fn(
    "listAuthoredPaths",
  )(function* (input) {
    const driver = yield* resolveDriver(input.cwd);
    const checkpoints = driver.checkpoints;
    return yield* checkpoints.listAuthoredPaths({
      ...input,
      fromCheckpointRef: yield* storedRef(driver, input.cwd, input.fromCheckpointRef),
      toCheckpointRef: yield* storedRef(driver, input.cwd, input.toCheckpointRef),
    });
  });

  const deleteCheckpointRefs: CheckpointStore["Service"]["deleteCheckpointRefs"] = Effect.fn(
    "deleteCheckpointRefs",
  )(function* (input) {
    const driver = yield* resolveDriver(input.cwd);
    const checkpoints = driver.checkpoints;
    if (!(yield* hasLegacyRefs(driver, input.cwd)))
      return yield* checkpoints.deleteCheckpointRefs(input);
    return yield* checkpoints.deleteCheckpointRefs({
      ...input,
      checkpointRefs: input.checkpointRefs.flatMap((ref) => {
        const legacy = legacyCheckpointRef(ref);
        return legacy === null ? [ref] : [ref, legacy];
      }),
    });
  });

  return CheckpointStore.of({
    isGitRepository,
    prepareProjectCheckpoint,
    captureCheckpoint,
    resolveCleanHead,
    captureHeadCheckpoint,
    hasCheckpointRef,
    copyCheckpointRef,
    copyCheckpointRefIfUnchanged,
    prepareRestore,
    restoreCheckpoint,
    saveIndex,
    diffCheckpoints,
    listAuthoredPaths,
    deleteCheckpointRefs,
  });
});

export const layer = Layer.effect(CheckpointStore, make);

// Tells providers which chats have no project and run in the folder the app made for them.
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as RuntimePolicy from "../orchestration-v2/RuntimePolicy.ts";
import { scratchFolderRoot } from "../project/ManagedProjectFolders.ts";

/** Lays `scratchFolder` over another runtime policy. */
export const layer = Layer.effect(
  RuntimePolicy.RuntimePolicyV2,
  Effect.gen(function* () {
    const base = yield* RuntimePolicy.RuntimePolicyV2;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { baseDir } = yield* ServerConfig.ServerConfig;
    const scratch = scratchFolderRoot(baseDir, path);

    return RuntimePolicy.RuntimePolicyV2.of({
      resolve: Effect.fn("ScratchFolderPolicy.resolve")(function* (input) {
        const policy = yield* base.resolve(input);
        if (policy.cwd === null) return policy;
        const cwd = path.resolve(policy.cwd);
        // With a linked scratch folder, No project can live at the link or at its target.
        const target = yield* fileSystem
          .realPath(scratch)
          .pipe(Effect.orElseSucceed(() => scratch));
        const isRoot = (folder: string) => folder === scratch || folder === target;
        if (!isRoot(cwd) && !isRoot(path.dirname(cwd))) return policy;
        // A scratch folder that became a project stays where it is, so ask whose chat this is.
        const project = yield* projects
          .get(input.thread.projectId)
          .pipe(Effect.orElseSucceed(Option.none));
        return Option.exists(project, ({ workspaceRoot }) => isRoot(path.resolve(workspaceRoot)))
          ? { ...policy, scratchFolder: true }
          : policy;
      }),
    });
  }),
);

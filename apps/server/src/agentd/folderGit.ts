import type { AgentdFolderGit } from "@t3tools/contracts/agentd";
import { CommandResolutionCache } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import { BundledGit } from "./BundledGit.ts";

/**
 * Looks at a project's folder again, now: the shell stream names only the folders whose lookup
 * worked, and an app that waits for one that didn't would wait for good (core#2187). A lookup that
 * works this time goes out on that stream; the answer says when there is no Git to do it with.
 */
export const makeFolderGit = Effect.gen(function* () {
  const resolver = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
  const enrichment = yield* ProjectEnrichmentService.ProjectEnrichmentService;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const bundledGit = yield* BundledGit;
  const resolutions = yield* CommandResolutionCache;
  const gitWorks = processRunner
    .run({ command: "git", args: ["--version"], timeout: "10 seconds" })
    .pipe(
      Effect.map((result) => result.code === 0),
      // Too slow to answer is not missing.
      Effect.catch((error) => Effect.succeed(error._tag === "ProcessTimeoutError")),
    );
  return Effect.fn("agentd.folderGit")(function* (cwd: string) {
    const known = yield* projects
      .listShells({ workspaceRoots: [cwd] })
      .pipe(Effect.orElseSucceed(() => []));
    if (known.length === 0) return { needsGit: false } satisfies AgentdFolderGit;
    // On Windows the app's own Git may still be unpacking.
    yield* bundledGit.settled;
    // A Git installed a moment ago counts now, not once the remembered lookup is old.
    resolutions.clear();
    const needsGit = yield* resolver.resolve(cwd).pipe(
      Effect.as(false),
      Effect.catch(() => Effect.map(gitWorks, (works) => !works)),
    );
    if (needsGit) return { needsGit } satisfies AgentdFolderGit;
    const held = yield* enrichment.peek(cwd);
    // The failure of a moment ago is held for some seconds, and would keep it from looking.
    if (!held.repositoryIdentityResolved && held.repositoryIdentity === null)
      yield* enrichment.invalidate([cwd]);
    yield* enrichment.request(cwd);
    return { needsGit } satisfies AgentdFolderGit;
  });
});

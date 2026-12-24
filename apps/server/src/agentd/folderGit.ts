import type { AgentdFolderGit } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";

import { ProcessSpawnError } from "../processRunner.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { BundledGit } from "./BundledGit.ts";

const isSpawnError = Schema.is(ProcessSpawnError);

const isWithoutGit = ({
  cause,
}: RepositoryIdentityResolver.RepositoryIdentityUnavailableError): boolean =>
  isSpawnError(cause) &&
  PlatformError.isPlatformError(cause.cause) &&
  cause.cause.reason._tag === "NotFound";

/**
 * Looks at a project's folder again, now: the shell stream names only the folders whose lookup
 * worked, and an app that waits for one that didn't would wait for good (core#2187). A lookup that
 * works this time goes out on that stream; the answer says when there is no Git to do it with.
 */
export const makeFolderGit = Effect.gen(function* () {
  const resolver = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
  const enrichment = yield* ProjectEnrichmentService.ProjectEnrichmentService;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const bundledGit = yield* BundledGit;
  return Effect.fn("agentd.folderGit")(function* (cwd: string) {
    const known = yield* projects
      .listShells({ workspaceRoots: [cwd] })
      .pipe(Effect.orElseSucceed(() => []));
    if (known.length === 0) return { needsGit: false } satisfies AgentdFolderGit;
    // On Windows the app's own Git may still be unpacking.
    yield* bundledGit.settled;
    const needsGit = yield* resolver.resolve(cwd).pipe(
      Effect.as(false),
      Effect.catch((error) => Effect.succeed(isWithoutGit(error))),
    );
    if (!needsGit) yield* enrichment.request(cwd);
    return { needsGit } satisfies AgentdFolderGit;
  });
});

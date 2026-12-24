import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EventId, ProjectId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  CommandResolutionCache,
  SpawnExecutableResolution,
  XcodeGitLocation,
} from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as TestClock from "effect/testing/TestClock";
import { afterEach, vi } from "vite-plus/test";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "../project/ProjectFaviconResolver.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import { makeFolderGit } from "./folderGit.ts";

const REMOTE = "https://github.com/example/repo.git";
const PATH_WITH_GIT = process.env.PATH ?? "";

afterEach(() => {
  vi.unstubAllEnvs();
});

/** The real resolver, enrichment and process runner, with what `computer` has for Git on PATH. */
const setUp = Effect.fnUntraced(function* (computer: "no-git" | "mac-stub" | "broken-git") {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "folder-git-" });
  const documents = path.join(root, "Documents", "Offers");
  const clone = path.join(root, "clone");
  const inClone = path.join(clone, "site");
  const bin = path.join(root, "bin");
  yield* Effect.forEach([documents, inClone, bin, path.join(clone, ".git", "objects")], (folder) =>
    fs.makeDirectory(folder, { recursive: true }),
  );
  yield* fs.makeDirectory(path.join(clone, ".git", "refs"));
  yield* fs.writeFileString(path.join(clone, ".git", "HEAD"), "ref: refs/heads/main\n");
  yield* fs.writeFileString(
    path.join(clone, ".git", "config"),
    `[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = ${REMOTE}\n`,
  );
  const installer = path.join(root, "installer-opened");
  if (computer === "mac-stub") {
    // As /usr/bin/git without the command line tools: opens a window, and answers nothing.
    const stub = `#!/bin/sh\necho "$@" >> '${installer}'\nexit 1\n`;
    yield* fs.writeFileString(path.join(bin, "git"), stub, { mode: 0o755 });
  }
  if (computer === "broken-git") {
    // As Xcode's Git before its licence is accepted.
    const refuses = "#!/bin/sh\necho 'You have not agreed to the Xcode license.' >&2\nexit 69\n";
    yield* fs.writeFileString(path.join(bin, "git"), refuses, { mode: 0o755 });
  }
  vi.stubEnv("PATH", bin);

  const spawner = yield* ProcessRunner.make();
  const on = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    computer === "mac-stub"
      ? effect.pipe(
          Effect.provideService(HostProcess.Platform, "darwin"),
          Effect.provideService(CommandResolutionCache, new Map()),
          Effect.provideService(SpawnExecutableResolution, (command) =>
            command === "git" ? "/usr/bin/git" : undefined,
          ),
          Effect.provideService(XcodeGitLocation, () => null),
        )
      : effect;
  const runner = ProcessRunner.ProcessRunner.of({ run: (input) => on(spawner.run(input)) });
  const resolver = yield* RepositoryIdentityResolver.make().pipe(
    Effect.provideService(ProcessRunner.ProcessRunner, runner),
  );
  const enrichment = yield* ProjectEnrichmentService.make().pipe(
    Effect.provideService(RepositoryIdentityResolver.RepositoryIdentityResolver, resolver),
    Effect.provideService(ProjectFaviconResolver.ProjectFaviconResolver, {
      invalidate: () => Effect.void,
      resolvePath: () => Effect.succeed(null),
    }),
  );
  const projects = yield* ProjectStore.ProjectStoreV2;
  const at = "2026-10-27T00:00:00.000Z";
  yield* Effect.forEach([documents, clone, inClone], (workspaceRoot, index) => {
    const projectId = ProjectId.make(`project:${workspaceRoot}`);
    return projects.apply({
      sequence: index + 1,
      eventId: EventId.make(`event:${workspaceRoot}`),
      aggregateKind: "project",
      aggregateId: projectId,
      occurredAt: at,
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId,
        title: "Project",
        workspaceRoot,
        defaultModelSelection: null,
        scripts: [],
        createdAt: at,
        updatedAt: at,
      },
    });
  });
  const folderGit = yield* makeFolderGit.pipe(
    Effect.provideService(RepositoryIdentityResolver.RepositoryIdentityResolver, resolver),
    Effect.provideService(ProjectEnrichmentService.ProjectEnrichmentService, enrichment),
    Effect.provideService(ProcessRunner.ProcessRunner, runner),
  );
  const changes = yield* enrichment.subscribeChanges;
  return {
    documents,
    clone,
    inClone,
    elsewhere: root,
    folderGit,
    /** What the shell stream says of a folder as an app connects. */
    looked: Effect.fnUntraced(function* (folder: string) {
      yield* enrichment.request(folder);
      return yield* PubSub.take(changes);
    }),
    changes,
    /** Another folder at the path of this one, whose project was removed and added again. */
    replace: Effect.fnUntraced(function* (folder: string, by: string) {
      yield* fs.remove(folder, { recursive: true });
      yield* fs.rename(by, folder);
      yield* enrichment.invalidate([folder]);
    }),
    installGit: Effect.sync(() => vi.stubEnv("PATH", PATH_WITH_GIT)),
    installerOpened: fs.exists(installer),
  };
});

const layer = ProjectStore.layer.pipe(
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provideMerge(NodeServices.layer),
  Layer.fresh,
);

it.layer(layer)("a computer without a working Git", (it) => {
  it.effect.each(["no-git", "mac-stub", "broken-git"] as const)(
    "says at once that an ordinary folder has no remote, and what needs Git (%s)",
    (computer) =>
      Effect.gen(function* () {
        const at = yield* setUp(computer);

        const ordinary = yield* at.looked(at.documents);
        expect(ordinary.repositoryIdentityResolved).toBe(true);
        expect(ordinary.enrichment.repositoryIdentity).toBeNull();
        expect(yield* at.folderGit(at.documents)).toEqual({ needsGit: false });

        for (const folder of [at.clone, at.inClone]) {
          expect((yield* at.looked(folder)).repositoryIdentityResolved).toBe(false);
          expect(yield* at.folderGit(folder)).toEqual({ needsGit: true });
        }
        // Asked about the app's projects only.
        expect(yield* at.folderGit(at.elsewhere)).toEqual({ needsGit: false });
        expect(yield* at.installerOpened).toBe(false);
      }),
  );

  it.effect("tells the app of the repository once Git is installed and it asks again", () =>
    Effect.gen(function* () {
      const at = yield* setUp("no-git");
      expect((yield* at.looked(at.clone)).repositoryIdentityResolved).toBe(false);
      expect(yield* at.folderGit(at.clone)).toEqual({ needsGit: true });

      yield* at.installGit;
      yield* TestClock.adjust("6 seconds");
      expect(yield* at.folderGit(at.clone)).toEqual({ needsGit: false });
      const found = yield* PubSub.take(at.changes);
      expect(found.enrichment.repositoryIdentity?.locator.remoteUrl).toBe(REMOTE);
    }),
  );

  it.effect("looks again at once when a clone takes the place of an ordinary folder", () =>
    Effect.gen(function* () {
      const at = yield* setUp("no-git");
      yield* at.installGit;
      expect((yield* at.looked(at.documents)).enrichment.repositoryIdentity).toBeNull();

      yield* at.replace(at.documents, at.clone);
      const found = yield* at.looked(at.documents);
      expect(found.enrichment.repositoryIdentity?.locator.remoteUrl).toBe(REMOTE);
    }),
  );
});

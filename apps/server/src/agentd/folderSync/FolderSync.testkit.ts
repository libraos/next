import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { AgentdFolderSync, AgentdFolderSyncId } from "@t3tools/contracts/agentdFolderSync";
import type { AuthMcpClientAccess } from "@t3tools/contracts/auth";
import {
  EnvironmentId,
  EventId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as ProviderContinuationRequests from "@t3tools/provider-core/server/ProviderContinuationRequests";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as McpToolkitSupport from "../../../testkit/McpToolkitSupport.ts";
import * as ProviderReplayHarness from "../../../testkit/ProviderReplayHarness.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { idleThreadProjection, liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as CommandReceiptStore from "../../orchestration-v2/CommandReceiptStore.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as EventStore from "../../orchestration-v2/EventStore.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import {
  descriptorOf,
  layerLinkingEnvironment,
  linkTo,
  servePeer,
} from "../../peer/PeerLinks.testkit.ts";
import * as PeerMcpClient from "../../peer/PeerMcpClient.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import * as FolderCopies from "./FolderCopies.ts";
import * as FolderCopyHttp from "./folderCopyHttp.ts";
import * as FolderSync from "./FolderSync.ts";
import * as FolderSyncAccess from "./FolderSyncAccess.ts";
import { layerFaultyDisk, noFaults } from "./folderDiskFaults.testkit.ts";
import { HeldRest } from "./folderHeld.ts";

// A computer and a cloud workspace, each a real server's part of it: the workspace behind its real
// sign-in, projects and thread store on a real socket, the computer linked to it, both with real
// folders. An agent's turn is its events in the workspace's store.

export const layerTestHost = Layer.mergeAll(NodeHttpServer.layerTest, VcsProcess.layer).pipe(
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const computer = descriptorOf("environment-computer", "Computer");
export const workspaceId = EnvironmentId.make("environment-workspace");
const FOLDER_NAME = "Client docs";
const localSession = "session-desktop";
/** How soon each side looks at the files it took out of their place. */
const layerHeldRest = Layer.succeed(HeldRest, Duration.millis(100));

/** Every file under a folder with its content, by path. */
const treeOf = Effect.fn("treeOf")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const tree: Record<string, string> = {};
  for (const path of yield* fs.readDirectory(root, { recursive: true })) {
    const file = paths.join(root, path);
    if ((yield* fs.lstat(file)).type === "File")
      tree[path.replaceAll(paths.sep, "/")] = yield* fs.readFileString(file);
  }
  return tree;
});
const filesAt = Effect.fn("filesAt")(function* (root: Effect.Effect<string>) {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const at = (path: string) => root.pipe(Effect.map((folder) => paths.join(folder, path)));
  return {
    at,
    put: Effect.fn("put")(function* (path: string, content: string | Uint8Array) {
      const file = yield* at(path);
      yield* fs.makeDirectory(paths.dirname(file), { recursive: true });
      yield* typeof content === "string"
        ? fs.writeFileString(file, content)
        : fs.writeFile(file, content);
    }, Effect.orDie),
    remove: (path: string) =>
      at(path).pipe(
        Effect.flatMap((file) => fs.remove(file, { recursive: true })),
        Effect.orDie,
      ),
    tree: root.pipe(
      Effect.flatMap(treeOf),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, paths),
      Effect.orDie,
    ),
  };
});

/** The workspace: its copies' routes on its real thread store and projects. */
const serveWorkspace = Effect.fn("serveWorkspace")(function* (
  stateDir: string,
  options: {
    readonly capabilities?: object;
    readonly copies?: (
      real: FolderCopies.FolderCopies["Service"],
    ) => FolderCopies.FolderCopies["Service"];
  },
) {
  const paths = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const faults = noFaults();
  const descriptor = descriptorOf(workspaceId, "Workspace", {
    folderCopies: true,
    ...options.capabilities,
  });
  const layerPlatform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
  const layerDatabase = Layer.succeedContext(
    yield* SqlitePersistence.layerMemory.pipe(Layer.provide(NodeServices.layer), Layer.build),
  );
  const layerStores = Layer.mergeAll(
    layerDatabase,
    EventStore.layer.pipe(Layer.provide(layerDatabase)),
    ProjectionStore.layer.pipe(Layer.provide(layerDatabase), Layer.provide(NodeCrypto.layer)),
  );
  const core = yield* ThreadManagement.layer.pipe(
    Layer.provideMerge(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
    Layer.provideMerge(
      Layer.merge(
        ProviderReplayHarness.layerWithRegistry(
          { name: "folder-sync-workspace" },
          ProviderAdapterRegistry.layerFromAdapters([]),
          {
            databaseLayer: layerDatabase,
            runEffectWorker: false,
            continuationRequests: Layer.succeed(
              ProviderContinuationRequests.ProviderContinuationRequests,
              { offer: () => Effect.void, take: Effect.never },
            ),
          },
        ).pipe(Layer.provide(layerPlatform)),
        ServerSettings.layerTest(),
      ),
    ),
    Layer.provideMerge(EventSink.layer.pipe(Layer.provide(layerStores))),
    Layer.provideMerge(layerStores),
    Layer.provide(layerPlatform),
    Layer.build,
  );
  const layerCore = Layer.succeedContext(core);
  const layerConfig = ServerConfig.layerTest(process.cwd(), stateDir);
  const services = yield* FolderCopies.layer.pipe(
    Layer.provide(layerFaultyDisk(faults)),
    Layer.provide(layerHeldRest),
    Layer.provideMerge(
      McpToolkitSupport.layerMcpToolkitSupport.pipe(
        Layer.provide(
          PeerMcpClient.layer.pipe(
            Layer.provideMerge(PeerLinks.layer),
            Layer.provide(FetchHttpClient.layer),
          ),
        ),
        Layer.provide(
          Layer.succeed(ServerEnvironment.ServerEnvironment, {
            getEnvironmentId: Effect.succeed(workspaceId),
            getDescriptor: Effect.succeed(descriptor),
          }),
        ),
        Layer.provide(FetchHttpClient.layer),
      ),
    ),
    Layer.provide(layerCore),
    Layer.provide(ServerSecretStore.layer.pipe(Layer.provideMerge(layerConfig))),
    Layer.provide(VcsProcess.layer),
    Layer.provideMerge(layerPlatform),
    Layer.build,
  );
  const real = Context.get(services, FolderCopies.FolderCopies);
  const peer = yield* servePeer(
    descriptor,
    Layer.empty,
    FolderCopyHttp.layerRoutes.pipe(
      Layer.provide(Layer.succeed(FolderCopies.FolderCopies, options.copies?.(real) ?? real)),
    ),
  );

  const { baseDir } = yield* ServerConfig.ServerConfig.pipe(Effect.provide(layerConfig));
  const copiesDir = paths.join(baseDir, "folders");
  const root = Effect.gen(function* () {
    const [copy] = yield* fs.readDirectory(copiesDir);
    return paths.join(copiesDir, copy!, FOLDER_NAME);
  }).pipe(Effect.orDie);

  const sink = Context.get(core, EventSink.EventSinkV2);
  const counter = yield* Ref.make(0);
  const threads = new Set<string>();
  const now = DateTime.now;
  const eventId = Ref.updateAndGet(counter, (count) => count + 1).pipe(
    Effect.map((count) => EventId.make(`event:folder-sync:${count}`)),
  );
  const projectService = Context.get(services, ProjectService.ProjectService);
  /** Begins an agent's turn in the copy; the answer ends it. */
  const beginTurn = Effect.fn("beginTurn")(function* (thread: string, ordinal = 1) {
    const threadId = ThreadId.make(`thread:${thread}`);
    const runId = RunId.make(`run:${thread}:${ordinal}`);
    const project = yield* projectService
      .getByWorkspaceRoot(yield* root)
      .pipe(Effect.map(Option.getOrThrow));
    const occurredAt = yield* now;
    if (!threads.has(threadId)) {
      threads.add(threadId);
      const shell = { ...liveThreadShell(threadId, { activeRunId: null }), projectId: project.id };
      yield* sink.write({
        events: [
          {
            id: yield* eventId,
            type: "thread.created",
            threadId,
            occurredAt,
            payload: idleThreadProjection(shell).thread,
          },
        ],
      });
    }
    const instanceId = ProviderInstanceId.make("codex");
    const run: OrchestrationV2Run = {
      id: runId,
      threadId,
      ordinal,
      providerInstanceId: instanceId,
      modelSelection: { instanceId, model: "gpt-5" },
      providerThreadId: null,
      userMessageId: MessageId.make(`message:${thread}:${ordinal}`),
      rootNodeId: null,
      activeAttemptId: null,
      status: "running",
      requestedAt: occurredAt,
      startedAt: occurredAt,
      completedAt: null,
      checkpointId: null,
      contextHandoffId: null,
    };
    yield* sink.write({
      events: [{ id: yield* eventId, type: "run.created", threadId, occurredAt, payload: run }],
    });
    const end = Effect.gen(function* () {
      const completedAt = yield* now;
      yield* sink.write({
        events: [
          {
            id: yield* eventId,
            type: "run.updated",
            threadId,
            occurredAt: completedAt,
            payload: { ...run, status: "completed", completedAt },
          },
        ],
      });
    }).pipe(Effect.orDie);
    return { turn: { threadId, runId }, end };
  }, Effect.orDie);

  return {
    ...peer,
    /** The ids of the copies it holds. */
    copies: fs.readDirectory(copiesDir).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => [])),
    removeCopies: fs.remove(copiesDir, { recursive: true }).pipe(Effect.orDie),
    faults,
    files: yield* filesAt(root),
    projects: projectService,
    beginTurn,
    /** One whole turn that does `work` in the copy. */
    turn: Effect.fn("turn")(function* <E>(
      thread: string,
      ordinal: number,
      work: Effect.Effect<void, E>,
    ) {
      const { turn, end } = yield* beginTurn(thread, ordinal);
      yield* work;
      yield* end;
      return turn;
    }),
  };
});

export interface WorldOptions {
  readonly capabilities?: object;
  readonly copies?: (
    real: FolderCopies.FolderCopies["Service"],
  ) => FolderCopies.FolderCopies["Service"];
  /** The computer's disk, over the real one. */
  readonly disk?: Layer.Layer<FileSystem.FileSystem, never, FileSystem.FileSystem | Path.Path>;
  readonly access?: AuthMcpClientAccess;
}

export type World = Effect.Success<ReturnType<typeof makeWorld>>;

export const makeWorld = Effect.fn("makeWorld")(function* (options: WorldOptions = {}) {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const top = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "folder-sync-" }));
  const root = paths.join(top, FOLDER_NAME);
  yield* fs.makeDirectory(root);
  const there = yield* serveWorkspace(paths.join(top, "workspace-state"), options);
  const linking = yield* layerLinkingEnvironment(computer).pipe(Layer.build);
  const links = Context.get(linking, PeerLinks.PeerLinks);

  const account = yield* Ref.make<string | null>("team:ada@example.com");
  const accountChanges = yield* PubSub.unbounded<void>();
  const linkResult = yield* Ref.make<"links" | FolderSyncAccess.FolderSyncLinkError>("links");
  const faults = noFaults();
  /** Whether a request may leave this computer now. */
  const online = { now: true, before: (_url: string): Promise<void> => Promise.resolve() };
  const projectId = ProjectId.make("project:client-docs");
  const store = Context.get(
    yield* ProjectStore.layer.pipe(Layer.provide(Layer.succeedContext(linking)), Layer.build),
    ProjectStore.ProjectStoreV2,
  );
  let added = 0;
  const addProject = Effect.fn("addProject")(function* (id: ProjectId, workspaceRoot: string) {
    const occurredAt = "2026-10-01T00:00:00.000Z";
    added += 1;
    yield* store.apply({
      sequence: added,
      eventId: EventId.make(`seed-project:${id}`),
      aggregateKind: "project",
      aggregateId: id,
      occurredAt,
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId: id,
        title: paths.basename(workspaceRoot),
        workspaceRoot,
        defaultModelSelection: null,
        scripts: [],
        createdAt: occurredAt,
        updatedAt: occurredAt,
      },
    });
    return id;
  }, Effect.orDie);
  yield* addProject(projectId, root);

  const fetch = yield* FetchHttpClient.Fetch;
  const overTheNet = Object.assign(
    async (input: string | URL | Request, init?: RequestInit) => {
      await online.before(String(input));
      if (!online.now) throw new TypeError("Network request failed");
      return fetch(input, init);
    },
    { preconnect: () => {} },
  );

  const layerComputer = FolderSync.layer.pipe(
    Layer.provide(options.disk ?? layerFaultyDisk(faults)),
    Layer.provide(layerHeldRest),
    Layer.provide(
      Layer.succeed(FolderSync.FolderSyncPace, {
        first: Duration.millis(100),
        last: Duration.millis(400),
        rarely: Duration.millis(400),
      }),
    ),
    Layer.provide(
      Layer.succeed(FolderSyncAccess.FolderSyncAccess, {
        account: Ref.get(account),
        accountChanges: PubSub.subscribe(accountChanges).pipe(
          Effect.map((changes) => PubSub.take(changes)),
        ),
        link: () =>
          Ref.get(linkResult).pipe(
            Effect.flatMap((result) =>
              result === "links"
                ? linkTo(links, there, options.access ?? "full-access").pipe(
                    Effect.as<string>(workspaceId),
                    Effect.orDie,
                  )
                : Effect.fail(result),
            ),
          ),
      }),
    ),
    Layer.provide(Layer.succeed(ProjectStore.ProjectStoreV2, store)),
    Layer.provide(Layer.succeedContext(linking)),
    Layer.provide(
      FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, overTheNet))),
    ),
    Layer.provide(ServerConfig.layerTest(process.cwd(), paths.join(top, "computer-state"))),
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    Layer.fresh,
  );

  /** Starts the computer's server, as after a restart; `stop` ends it as a crash would. */
  const boot = Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const sync = Context.get(
      yield* Layer.buildWithScope(layerComputer, scope),
      FolderSync.FolderSync,
    );
    /** The folder's state once `done` holds of it. */
    const until = (done: (folder: AgentdFolderSync) => boolean) =>
      sync.subscribe.pipe(
        Stream.scan(
          (): ReadonlyMap<string, AgentdFolderSync> => new Map(),
          (held, event) => {
            if (event.kind === "folders")
              return new Map(event.folders.map((folder) => [folder.folderId, folder]));
            const next = new Map(held);
            if (event.kind === "folder") next.set(event.folder.folderId, event.folder);
            else if (event.kind === "forgotten") next.delete(event.folderId);
            else next.set(event.folderId, { ...held.get(event.folderId)!, status: event.status });
            return next;
          },
        ),
        Stream.map((folders) => [...folders.values()].find(done)),
        Stream.filter((folder) => folder !== undefined),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      );
    return {
      sync,
      until,
      start: sync.start({ projectId, workspace: "work" }, localSession),
      bring: (folderId: AgentdFolderSyncId) => sync.bringUpToDate({ folderId }),
      stop: Scope.close(scope, Exit.void),
    };
  });

  return {
    top,
    // As `faults` names paths.
    root: root.replaceAll(paths.sep, "/"),
    projectId,
    here: yield* filesAt(Effect.succeed(root)),
    there: there.files,
    workspace: there,
    links,
    account,
    /** Signs another account in, or out. */
    signIn: (next: string | null) =>
      Ref.set(account, next).pipe(Effect.andThen(PubSub.publish(accountChanges, undefined))),
    linkResult,
    faults,
    online,
    addProject,
    boot,
  };
});

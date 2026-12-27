import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { type ChatAttachment, ChatAttachmentId } from "@t3tools/contracts/chatAttachment";
import {
  CommandId,
  EnvironmentId,
  EventId,
  NodeId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  linkOriginIsFenced,
  OrchestrationV2TurnItem,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import type { Project } from "@t3tools/contracts/project";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { TaskFolder } from "@t3tools/contracts/workspaceFolders";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Context from "effect/Context";
import * as Queue from "effect/Queue";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { IsFolderCopy } from "../../agentd/folderSync/folderCopyLookup.ts";
import { ATTACHMENT_UPLOAD_ROUTE_PREFIX } from "../../assets/AttachmentUpload.ts";
import * as AssetSigner from "../../assets/AssetSigner.ts";
import { createAttachmentId } from "../../attachmentStore.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as ServerHttp from "../../http.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import * as CommandReceiptStore from "../../orchestration-v2/CommandReceiptStore.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as EventStore from "../../orchestration-v2/EventStore.ts";
import * as ImportedHistory from "../../orchestration-v2/importedHistory.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadImportService from "../../orchestration-v2/ThreadImportService.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../../../testkit/CapturingCodexAdapter.ts";
import * as McpToolkitSupport from "../../../testkit/McpToolkitSupport.ts";
import * as ProviderReplayHarness from "../../../testkit/ProviderReplayHarness.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import * as TaskFolders from "../../workspace/TaskFolders.ts";
import * as PeerForwarding from "../PeerForwarding.ts";
import * as PeerLinks from "../PeerLinks.ts";
import { descriptorOf, layerLinkingEnvironment, linkTo, servePeer } from "../PeerLinks.testkit.ts";
import * as PeerMcpClient from "../PeerMcpClient.ts";
import * as HandoffGit from "./HandoffGit.ts";
import * as HandoffImport from "./HandoffImport.ts";
import * as ThreadHandoff from "./ThreadHandoff.ts";

// A thread on the laptop moves to the box: both are real orchestrators, the
// box behind its real /mcp, OAuth and upload route, the laptop linked to it,
// and both with a real clone of the same repository. The thread arrives with
// its conversation and its git work, and only one copy stays live.

const laptop = descriptorOf("environment-laptop", "Laptop");
const box = descriptorOf("environment-box", "Box");
const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };

const git = (cwd: string, args: ReadonlyArray<string>) =>
  VcsProcess.VcsProcess.pipe(
    Effect.flatMap((processes) =>
      processes.run({
        operation: "ThreadHandoff.test",
        command: "git",
        cwd,
        args,
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "Test",
          GIT_AUTHOR_EMAIL: "test@example.com",
          GIT_COMMITTER_NAME: "Test",
          GIT_COMMITTER_EMAIL: "test@example.com",
        },
      }),
    ),
    Effect.map((result) => result.stdout),
    Effect.orDie,
  );

/** An origin and the laptop's and the box's clones of it. */
const makeRepos = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-thread-handoff-" });
  const origin = path.join(root, "origin.git");
  const seed = path.join(root, "seed");
  yield* fileSystem.makeDirectory(seed);
  yield* git(root, ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  yield* git(seed, ["init", "--quiet", "--initial-branch=main"]);
  yield* fileSystem.writeFileString(path.join(seed, "app.ts"), "export const version = 1;\n");
  yield* git(seed, ["add", "."]);
  yield* git(seed, ["commit", "--quiet", "-m", "start"]);
  yield* git(seed, ["remote", "add", "origin", origin]);
  yield* git(seed, ["push", "--quiet", "origin", "main"]);
  const laptopRepo = path.join(root, "laptop");
  const boxRepo = path.join(root, "box");
  yield* git(root, ["clone", "--quiet", origin, laptopRepo]);
  yield* git(root, ["clone", "--quiet", origin, boxRepo]);
  // A local remote names no repository to match on, so each clone knows the origin by a
  // forge address that git rewrites to the local one.
  const forgeUrl = "https://github.com/acme/handoff-app.git";
  for (const repo of [laptopRepo, boxRepo]) {
    yield* git(repo, ["remote", "set-url", "origin", forgeUrl]);
    yield* git(repo, ["config", `url.${origin}.insteadOf`, forgeUrl]);
  }
  return { root, laptopRepo, boxRepo, origin, forgeUrl };
});

const projectAt = (id: string, workspaceRoot: string): Project => ({
  id: ProjectId.make(id),
  title: "app",
  workspaceRoot,
  // Blank, as a cold enrichment cache leaves it: both sides resolve the
  // clones' shared origin themselves.
  repositoryIdentity: null,
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
  deletedAt: null,
});

/** Seeds `projects` into the environment's real ProjectStore so ProjectService resolves them. */
const seedProjects = (projects: ReadonlyArray<Project>) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const store = yield* ProjectStore.ProjectStoreV2;
      yield* Effect.forEach(projects, (project, index) =>
        store.apply({
          sequence: index + 1,
          eventId: EventId.make(`seed-project:${project.id}`),
          aggregateKind: "project",
          aggregateId: project.id,
          occurredAt: project.createdAt,
          commandId: null,
          causationEventId: null,
          correlationId: null,
          metadata: {},
          type: "project.created",
          payload: {
            projectId: project.id,
            title: project.title,
            workspaceRoot: project.workspaceRoot,
            defaultModelSelection: project.defaultModelSelection,
            scripts: project.scripts,
            ...(project.trackedFolders === undefined
              ? {}
              : { trackedFolders: project.trackedFolders }),
            createdAt: project.createdAt,
            updatedAt: project.updatedAt,
          },
        }),
      );
      yield* Effect.forEach(
        projects.filter((project) => project.archivedAt != null),
        (project, index) =>
          store.apply({
            sequence: projects.length + index + 1,
            eventId: EventId.make(`archive-project:${project.id}`),
            aggregateKind: "project",
            aggregateId: project.id,
            occurredAt: project.updatedAt,
            commandId: null,
            causationEventId: null,
            correlationId: null,
            metadata: {},
            type: "project.meta-updated",
            payload: {
              projectId: project.id,
              archivedAt: project.archivedAt,
              updatedAt: project.updatedAt,
            },
          }),
      );
    }),
  ).pipe(Layer.provide(ProjectStore.layer));

/** What each test runs on: a test HTTP server, git, and Node. */
const layerTestHost = Layer.mergeAll(NodeHttpServer.layerTest, VcsProcess.layer).pipe(
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

/** A real orchestrator on an in-memory database, with a capturing provider. */
const layerOrchestration = (
  name: string,
  workspace: string,
  captured: Ref.Ref<ReadonlyArray<CapturedTurn>>,
  holdTurn?: Effect.Effect<void>,
  agent: Pick<
    Parameters<typeof makeCapturingCodexAdapter>[1],
    "driver" | "injectsHistory" | "modelSelection"
  > = { modelSelection },
  attachmentsDir?: string,
) => {
  const layerDatabase = SqlitePersistence.layerMemory;
  const layerStores = Layer.mergeAll(
    layerDatabase,
    EventStore.layer.pipe(Layer.provideMerge(layerDatabase)),
    ProjectionStore.layer.pipe(Layer.provideMerge(layerDatabase)),
  );
  const layerOrchestrator = ProviderReplayHarness.layerWithRegistry(
    {
      name,
      runtimePolicyOverride: {
        cwd: workspace,
        approvalPolicy: "never",
        sandboxPolicy: { type: "readOnly", access: { type: "fullAccess" }, networkAccess: false },
      },
    },
    ProviderAdapterRegistry.layerSingle(
      makeCapturingCodexAdapter(captured, {
        response: `${name} replied.`,
        ...agent,
        ...(holdTurn === undefined ? {} : { holdTurn }),
      }),
    ),
    {
      databaseLayer: layerDatabase,
      ...(attachmentsDir === undefined ? {} : { attachmentsDir }),
    },
  );
  return ThreadManagement.layer.pipe(
    Layer.provideMerge(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
    Layer.provideMerge(Layer.merge(layerOrchestrator, ServerSettings.layerTest())),
    Layer.provideMerge(EventSink.layer.pipe(Layer.provide(layerStores))),
    Layer.provideMerge(layerStores),
  );
};

/** The box: its real tools on a real /mcp, with uploads, on its own repo. */
const serveBox = (
  boxRepo: string,
  stateDir: string,
  captured: Ref.Ref<ReadonlyArray<CapturedTurn>>,
  projects: ReadonlyArray<Project> = [projectAt("project:box", boxRepo)],
  descriptor = box,
  agent?: Parameters<typeof layerOrchestration>[4],
) =>
  Effect.gen(function* () {
    const filesDir = `${stateDir}-files`;
    const core = yield* Layer.mergeAll(
      ThreadImportService.layer.pipe(
        Layer.provideMerge(
          layerOrchestration("box", boxRepo, captured, undefined, agent, filesDir),
        ),
      ),
      VcsProcess.layer,
    ).pipe(
      Layer.provide(NodeCrypto.layer),
      // Not merged out: uploads are signed, stored and read with the served peer's own.
      Layer.provide(
        ServerSecretStore.layer.pipe(
          Layer.provideMerge(ServerConfig.layerTest(process.cwd(), stateDir)),
        ),
      ),
      Layer.provideMerge(NodeServices.layer),
      Layer.build,
    );
    const layerCore = Layer.succeedContext(core);
    // One signer for the tool that signs an upload URL and the route that checks it.
    const layerUploads = Layer.succeedContext(
      yield* Layer.mergeAll(AssetSigner.layer, DocumentText.layer).pipe(
        Layer.provide(
          ServerSecretStore.layer.pipe(
            Layer.provideMerge(ServerConfig.layerTest(process.cwd(), stateDir)),
          ),
        ),
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        Layer.build,
      ),
    );
    const layerBoxEnv = Layer.succeed(ServerEnvironment.ServerEnvironment, {
      getEnvironmentId: Effect.succeed(descriptor.environmentId),
      getDescriptor: Effect.succeed(descriptor),
    });
    const layerBoxPeerLinks = PeerMcpClient.layer.pipe(
      Layer.provideMerge(PeerLinks.layer),
      Layer.provide(FetchHttpClient.layer),
    );
    const layerBoxSupport = McpToolkitSupport.layerMcpToolkitSupport.pipe(
      Layer.provideMerge(seedProjects(projects)),
      Layer.provide(ServerConfig.layerTest(process.cwd(), stateDir)),
      Layer.provide(layerBoxPeerLinks),
      Layer.provide(layerBoxEnv),
      Layer.provide(FetchHttpClient.layer),
    );
    const tools = Layer.mergeAll(
      McpHttpServer.layerOrchestratorToolkit,
      McpHttpServer.layerProjectRegistration,
      McpHttpServer.layerAttachmentToolkit,
    ).pipe(
      Layer.provide(HandoffImport.layer.pipe(Layer.provide(HandoffGit.layer))),
      Layer.provide(layerBoxSupport),
      Layer.provide(layerCore),
      Layer.provide(layerUploads),
      Layer.provide(NodeCrypto.layer),
    );
    const served = yield* servePeer(descriptor, tools, ServerHttp.layerAttachmentUploadRoute).pipe(
      Effect.provide(Layer.merge(layerCore, layerUploads)),
    );
    // The orchestrator and the routes are one server's: they store files in one place.
    yield* (yield* FileSystem.FileSystem).symlink(served.attachmentsDir, filesDir);
    return {
      ...served,
      filesDir,
      orchestrator: Context.get(core, Orchestrator.OrchestratorV2),
    };
  });

/** The laptop's folder has a copy on the box, which is kept in step without the move. */
const layerFolderCopy = (copy: ProjectId) =>
  Layer.succeed(IsFolderCopy, ({ projectId, environmentId, copyProjectId }) =>
    Effect.succeed(
      projectId === "project:laptop" &&
        environmentId === box.environmentId &&
        copyProjectId === copy,
    ),
  );

/** The laptop: a real orchestrator with a thread mid-conversation, linked to the box. */
const makeLaptop = (
  laptopRepo: string,
  captured: Ref.Ref<ReadonlyArray<CapturedTurn>>,
  holdTurn?: Effect.Effect<void>,
  lostImportReplies?: Ref.Ref<number>,
  pauseFirstPack?: Effect.Effect<void>,
  laptopProjects: ReadonlyArray<Project> = [projectAt("project:laptop", laptopRepo)],
  taskFolder?: TaskFolder,
  // Runs after each settle reads a thread's turns, before it acts on them.
  afterSettleReadsTurns?: Effect.Effect<void>,
  // Runs before each call to a peer, which its failure answers instead.
  beforeCall?: (tool: string, input: object) => Effect.Effect<void, OrchestratorMcpFailure>,
  // The project there that is the copy of the laptop's folder.
  copyThere?: ProjectId,
) =>
  Effect.gen(function* () {
    const linking = yield* layerLinkingEnvironment(laptop).pipe(Layer.build);
    const path = yield* Path.Path;
    const core = yield* layerOrchestration("laptop", laptopRepo, captured, holdTurn).pipe(
      Layer.provideMerge(
        ServerSecretStore.layer.pipe(
          Layer.provideMerge(
            ServerConfig.layerTest(
              process.cwd(),
              path.join(path.dirname(laptopRepo), "laptop-state"),
            ),
          ),
        ),
      ),
      Layer.provideMerge(NodeServices.layer),
      Layer.build,
    );
    const forwarding =
      lostImportReplies === undefined && beforeCall === undefined
        ? PeerForwarding.layer
        : Layer.effect(
            PeerForwarding.PeerForwarding,
            Effect.gen(function* () {
              const peer = yield* PeerForwarding.PeerForwarding;
              return PeerForwarding.PeerForwarding.of({
                ...peer,
                call: (scope, tool, environmentId, input) =>
                  (beforeCall?.(tool.name, input as object) ?? Effect.void).pipe(
                    Effect.andThen(peer.call(scope, tool, environmentId, input)),
                    Effect.tap(() =>
                      tool.name === "thread_import" && lostImportReplies !== undefined
                        ? Ref.getAndUpdate(lostImportReplies, (count) =>
                            Math.max(0, count - 1),
                          ).pipe(
                            Effect.flatMap((count) =>
                              count > 0
                                ? Effect.fail(
                                    new OrchestratorMcpFailure({
                                      code: "orchestration_error",
                                      message: "The linked environment stopped answering.",
                                    }),
                                  )
                                : Effect.void,
                            ),
                          )
                        : Effect.void,
                    ),
                  ),
              });
            }),
          ).pipe(Layer.provide(PeerForwarding.layer));
    const handoffGit =
      pauseFirstPack === undefined
        ? HandoffGit.layer
        : Layer.effect(
            HandoffGit.HandoffGit,
            Effect.gen(function* () {
              const git = yield* HandoffGit.HandoffGit;
              const first = yield* Ref.make(true);
              return HandoffGit.HandoffGit.of({
                ...git,
                pack: (input) =>
                  Ref.getAndSet(first, false).pipe(
                    Effect.flatMap((pause) => (pause ? pauseFirstPack : Effect.void)),
                    Effect.andThen(git.pack(input)),
                  ),
              });
            }),
          ).pipe(Layer.provide(HandoffGit.layer));
    const threadsHere =
      afterSettleReadsTurns === undefined
        ? Layer.empty
        : Layer.effect(
            ThreadManagement.ThreadManagementService,
            Effect.gen(function* () {
              const threads = yield* ThreadManagement.ThreadManagementService;
              return ThreadManagement.ThreadManagementService.of({
                ...threads,
                getThreadRecords: (id, kinds, options) => {
                  const read: ReadonlyArray<string> = kinds;
                  return threads
                    .getThreadRecords(id, kinds, options)
                    .pipe(
                      Effect.tap(() =>
                        read.includes("runs") && read.includes("messages")
                          ? afterSettleReadsTurns
                          : Effect.void,
                      ),
                    );
                },
              });
            }),
          ).pipe(Layer.provide(Layer.succeedContext(core)));
    const layerTaskFolders =
      taskFolder === undefined
        ? Layer.empty
        : Layer.effect(
            TaskFolders.TaskFolders,
            Effect.map(TaskFolders.TaskFolders, (real) =>
              TaskFolders.TaskFolders.of({
                ...real,
                find: (target) =>
                  Effect.succeed(target.startsWith(taskFolder.root) ? taskFolder : null),
              }),
            ),
          );
    const layerHere = ThreadHandoff.layer.pipe(
      Layer.provideMerge(forwarding),
      Layer.provide(handoffGit),
      Layer.provide(copyThere === undefined ? Layer.empty : layerFolderCopy(copyThere)),
      Layer.provide(layerTaskFolders),
      Layer.provide(McpToolkitSupport.layerMcpToolkitSupport),
      Layer.provide(seedProjects(laptopProjects)),
      Layer.provide(
        Layer.succeed(ServerEnvironment.ServerEnvironment, {
          getEnvironmentId: Effect.succeed(laptop.environmentId),
          getDescriptor: Effect.succeed(laptop),
        }),
      ),
      Layer.provide(Layer.succeedContext(linking)),
      Layer.provide(threadsHere),
      Layer.provide(Layer.succeedContext(core)),
      Layer.provide(VcsProcess.layer),
      Layer.provide(NodeCrypto.layer),
      // Uploads go to the box's own address, not the test server's.
      Layer.provide(FetchHttpClient.layer),
      Layer.provideMerge(NodeServices.layer),
      Layer.fresh,
    );
    const here = yield* Layer.build(layerHere);
    return {
      links: Context.get(linking, PeerLinks.PeerLinks),
      sink: Context.get(core, EventSink.EventSinkV2),
      orchestrator: Context.get(core, Orchestrator.OrchestratorV2),
      threads: Context.get(core, ThreadManagement.ThreadManagementService),
      handoff: Context.get(here, ThreadHandoff.ThreadHandoff),
      attachmentsDir: Context.get(core, ServerConfig.ServerConfig).attachmentsDir,
    };
  });

const threadId = ThreadId.make("thread:laptop-login");

/** The laptop's thread: one finished turn about the bug, on the laptop's checkout. */
const createThread = (
  laptopEnv: Effect.Success<ReturnType<typeof makeLaptop>>,
  laptopRepo: string | null,
  id = threadId,
) =>
  laptopEnv.orchestrator.dispatch({
    type: "thread.create",
    createdBy: "user",
    creationSource: "web",
    commandId: CommandId.make(`command:create:${id}`),
    threadId: id,
    projectId: ProjectId.make("project:laptop"),
    title: "Flaky login test",
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: laptopRepo,
  });

const seedThread = (
  laptopEnv: Effect.Success<ReturnType<typeof makeLaptop>>,
  laptopRepo: string,
  worktreePath: string | null = laptopRepo,
) =>
  Effect.gen(function* () {
    yield* createThread(laptopEnv, worktreePath);
    yield* laptopEnv.orchestrator.dispatch({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "web",
      commandId: CommandId.make("command:send:laptop-login"),
      threadId,
      messageId: MessageId.make("message:laptop-login:1"),
      text: "LAPTOP_QUESTION: why does the login test flake?",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
    });
    yield* idle(laptopEnv.orchestrator, threadId);
  });

/** The thread's projection once `done` holds, read after each of its events. */
const until = (
  orchestrator: Orchestrator.OrchestratorV2["Service"],
  id: ThreadId,
  done: (projection: OrchestrationV2ThreadProjection) => boolean,
) =>
  orchestrator.streamStoredEvents.pipe(
    Stream.filter((stored) => stored.event.threadId === id),
    Stream.mapEffect(() => orchestrator.getThreadProjection(id)),
    Stream.filter(done),
    Stream.runHead,
    Effect.flatMap(Effect.fromOption),
    Effect.orDie,
  );

const idle = (orchestrator: Orchestrator.OrchestratorV2["Service"], id: ThreadId) =>
  until(
    orchestrator,
    id,
    (projection) =>
      projection.runs.length > 0 &&
      projection.runs.every(
        (run) => !["queued", "starting", "running", "waiting", "preparing"].includes(run.status),
      ),
  );

it.live("picks the only active project there when another clone is archived", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, laptopRepo, boxRepo, origin, forgeUrl } = yield* makeRepos;
      const oldRepo = path.join(root, "old");
      yield* git(root, ["clone", "--quiet", origin, oldRepo]);
      yield* git(oldRepo, ["remote", "set-url", "origin", forgeUrl]);
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const active = projectAt("project:box", boxRepo);
      const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns, [
        active,
        { ...projectAt("project:old", oldRepo), title: "old", archivedAt: active.updatedAt },
      ]);
      const a = yield* makeLaptop(laptopRepo, turns);
      yield* linkTo(a.links, b, "full-access");
      yield* createThread(a, laptopRepo);

      expect((yield* a.handoff.options(threadId)).options).toMatchObject([
        { environmentId: box.environmentId, projectId: active.id, reason: null },
      ]);
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

it.live("finishes the original thread move after disconnecting during packaging", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, laptopRepo, boxRepo } = yield* makeRepos;
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns);
      const packaging = yield* Deferred.make<void>();
      const resume = yield* Deferred.make<void>();
      const a = yield* makeLaptop(
        laptopRepo,
        turns,
        undefined,
        undefined,
        Deferred.succeed(packaging, undefined).pipe(Effect.andThen(Deferred.await(resume))),
      );
      yield* linkTo(a.links, b, "full-access");
      yield* seedThread(a, laptopRepo);

      const request = yield* a.handoff
        .start({
          threadId,
          environmentId: box.environmentId,
          projectId: ProjectId.make("project:box"),
        })
        .pipe(Effect.forkScoped);
      yield* Deferred.await(packaging);
      const source = yield* a.orchestrator.getThreadProjection(threadId);
      // A WebSocket disconnect interrupts its outstanding request.
      const disconnect = yield* Fiber.interrupt(request).pipe(
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* Deferred.succeed(resume, undefined);
      yield* Fiber.join(disconnect);

      const after = yield* until(
        a.orchestrator,
        threadId,
        ({ thread }) => thread.handoff?.state === "departed",
      );
      expect(after.thread.handoff?.handoffId).toBe(source.thread.handoff?.handoffId);
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

it.live.each([
  { lost: 0, checkoutRemoved: false },
  { lost: 2, checkoutRemoved: false },
  { lost: 2, checkoutRemoved: true },
])(
  "a thread moves with its conversation and work after $lost lost import replies (checkout removed: $checkoutRemoved)",
  ({ lost, checkoutRemoved }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { root, laptopRepo, boxRepo } = yield* makeRepos;
        const boxTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const laptopTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const b = yield* serveBox(boxRepo, path.join(root, "box-state"), boxTurns);
        const dropped = yield* Ref.make(lost);
        const a = yield* makeLaptop(laptopRepo, laptopTurns, undefined, dropped);
        yield* linkTo(a.links, b, "full-access");
        yield* seedThread(a, laptopRepo);
        yield* a.orchestrator.dispatch({
          type: "thread.pin",
          commandId: CommandId.make("command:pin:laptop-login"),
          threadId,
          orderKey: "gm",
        });
        const { pinnedAt } = (yield* a.orchestrator.getThreadProjection(threadId)).thread;

        // The thread's work on the laptop: an unpushed commit, then uncommitted edits.
        yield* git(laptopRepo, ["checkout", "--quiet", "-b", "fix/login"]);
        yield* fileSystem.writeFileString(
          path.join(laptopRepo, "app.ts"),
          "export const version = 2;\n",
        );
        yield* git(laptopRepo, ["commit", "--quiet", "-am", "unpushed fix"]);
        yield* fileSystem.writeFileString(
          path.join(laptopRepo, "app.ts"),
          "export const version = 3;\n",
        );
        yield* fileSystem.writeFileString(path.join(laptopRepo, "notes.md"), "# findings\n");

        expect((yield* a.handoff.options(threadId)).options).toEqual([
          {
            environmentId: box.environmentId,
            label: "Box",
            projectId: "project:box",
            reason: null,
          },
        ]);
        const start = a.handoff.start({ threadId, environmentId: box.environmentId });
        if (lost > 0) {
          yield* Effect.flip(start);
          const before = yield* a.orchestrator.getThreadProjection(threadId);
          expect(before.thread.handoff?.state).toBe("departing");
          if (checkoutRemoved) {
            expect((yield* b.orchestrator.getShellSnapshot()).threads).toHaveLength(1);
            yield* fileSystem.remove(laptopRepo, { recursive: true });
          }
          yield* a.handoff.settle(threadId);
        } else {
          yield* start;
        }
        const source = yield* a.orchestrator.getThreadProjection(threadId);
        const moved = source.thread.handoff;
        expect(moved?.state).toBe("departed");
        if (moved?.state !== "departed") return;

        // On the box: the thread, its history, its first run with that context.
        const there = yield* idle(b.orchestrator, moved.threadId);
        expect(there.thread.historyOrigin).toBe("v1_import");
        expect(pinnedAt).toBeDefined();
        expect(there.thread).toMatchObject({ pinnedAt, pinOrderKey: "gm" });
        expect(there.messages.some((message) => message.text.includes("LAPTOP_QUESTION"))).toBe(
          true,
        );
        const [firstTurn] = yield* Ref.get(boxTurns);
        expect(firstTurn?.text).toContain("LAPTOP_QUESTION");
        expect(firstTurn?.text).toContain("Continue where it left off.");
        // ...in a new worktree on the branch, with the commit and the edits.
        const worktree = there.thread.worktreePath!;
        expect(there.thread.branch).toBe("fix/login");
        expect((yield* git(worktree, ["log", "-1", "--format=%s"])).trim()).toBe("unpushed fix");
        expect(yield* fileSystem.readFileString(path.join(worktree, "app.ts"))).toBe(
          "export const version = 3;\n",
        );
        expect(yield* fileSystem.readFileString(path.join(worktree, "notes.md"))).toBe(
          "# findings\n",
        );

        // On the laptop: read-only, pointing at the box.
        const here = yield* a.orchestrator.getThreadProjection(threadId);
        expect(here.thread.handoff).toMatchObject({ state: "departed", threadId: moved.threadId });
        const refused = yield* a.orchestrator
          .dispatch({
            type: "message.dispatch",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make("command:send:after-move"),
            threadId,
            messageId: MessageId.make("message:after-move"),
            text: "Still here?",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
          })
          .pipe(Effect.flip);
        expect(refused.message).toBe("This thread moved to Box. Continue it there.");
      }),
    ).pipe(Effect.provide(layerTestHost)),
);

it.live("a thread whose subagents were stopped moves with their task and their work", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root, laptopRepo, boxRepo } = yield* makeRepos;
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns);
      const releases = yield* Queue.unbounded<void>();
      const a = yield* makeLaptop(laptopRepo, turns, Queue.take(releases));
      yield* linkTo(a.links, b, "full-access");
      const seeding = yield* seedThread(a, laptopRepo).pipe(Effect.forkScoped);
      const asked = (yield* until(a.orchestrator, threadId, (projection) =>
        projection.runs.some((run) => run.status === "running"),
      )).runs.at(-1)!;
      yield* a.orchestrator.dispatch({
        type: "delegated_task.request",
        commandId: CommandId.make("command:delegate:laptop-login"),
        parentThreadId: threadId,
        parentRunId: asked.id,
        parentNodeId: asked.rootNodeId!,
        task: "SUBAGENT_TASK: bisect the flake",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        completionWake: "always",
        createdBy: "agent",
        creationSource: "mcp",
      });
      // The thread's own turn ends; its subagent is still at work.
      yield* Queue.offer(releases, undefined);
      yield* Fiber.join(seeding);
      const refused = yield* a.handoff
        .start({ threadId, environmentId: box.environmentId })
        .pipe(Effect.flip);
      expect(refused.message).toContain("subagents are still working");

      // Dispose before stopping so the completion cannot wake the parent during the move.
      const [task] = (yield* a.orchestrator.getThreadProjection(threadId)).subagents;
      yield* a.orchestrator.dispatch({
        type: "delegated_task.completion-delivery.dispose",
        commandId: CommandId.make("command:delegate:laptop-login:dispose"),
        parentThreadId: threadId,
        taskId: task!.id,
      });
      yield* a.threads.stopDelegatedTasks({
        threadId,
        commandId: CommandId.make("command:delegate:laptop-login:stop"),
      });
      // The subagent worked in a checkout of its own, and left a file there.
      const child = task!.childThreadId!;
      const own = path.join(root, "laptop-subagent");
      yield* git(laptopRepo, ["worktree", "add", "--quiet", "-b", "sub/bisect", own]);
      // Only the subagent branch uses LFS.
      yield* fileSystem.writeFileString(
        path.join(own, "asset.bin"),
        `version https://git-lfs.github.com/spec/v1\noid sha256:${"a".repeat(64)}\nsize 123\n`,
      );
      yield* git(own, ["add", "asset.bin"]);
      yield* git(own, ["commit", "--quiet", "-m", "Add LFS asset"]);
      yield* git(own, ["push", "--quiet", "--no-verify", "origin", "HEAD"]);
      yield* fileSystem.writeFileString(path.join(own, "bisect.md"), "# first bad commit\n");
      yield* a.orchestrator.dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make("command:delegate:laptop-login:checkout"),
        threadId: child,
        branch: "sub/bisect",
        worktreePath: own,
      });
      const [stopped] = (yield* until(a.orchestrator, threadId, (projection) =>
        ["cancelled", "interrupted"].includes(projection.subagents[0]?.status ?? ""),
      )).subagents;
      // The newest result alone exceeds one report chunk. Older reports exhaust both budgets.
      const newest = "結果".repeat(3900) + " NEWEST_RESULT";
      yield* a.sink.write({
        events: [
          {
            type: "message.updated",
            threadId,
            runId: asked.id,
            id: EventId.make("event:laptop:answer"),
            occurredAt: stopped!.updatedAt,
            payload: {
              id: MessageId.make("message:laptop:answer"),
              threadId,
              runId: asked.id,
              nodeId: asked.rootNodeId,
              role: "assistant",
              text: "LAPTOP_ANSWER: retry race. " + "trace ".repeat(1000),
              attachments: [],
              streaming: false,
              createdBy: "agent",
              creationSource: "provider",
              createdAt: stopped!.updatedAt,
              updatedAt: stopped!.updatedAt,
            },
          },
          {
            type: "subagent.updated",
            threadId,
            id: EventId.make("event:report:latest"),
            occurredAt: stopped!.updatedAt,
            payload: { ...stopped!, startedAt: stopped!.updatedAt, result: newest },
          },
          ...Array.from({ length: 21 }, (_, index) => ({
            type: "subagent.updated" as const,
            threadId,
            id: EventId.make(`event:report:${index}`),
            occurredAt: stopped!.updatedAt,
            payload: {
              ...stopped!,
              id: NodeId.make(`node:report:${index}`),
              childThreadId: null,
              startedAt: null,
              origin: "provider_native" as const,
              status: "completed" as const,
              prompt: `Check log ${index} for retries`,
              result: `LOG_RESULT ${index} found retries ` + "x".repeat(7900),
            },
          })),
        ],
      });
      yield* a.handoff.start({ threadId, environmentId: box.environmentId });
      const moved = (yield* a.orchestrator.getThreadProjection(threadId)).thread.handoff;
      if (moved?.state !== "departed") return yield* Effect.die("the thread did not move");
      const there = yield* idle(b.orchestrator, moved.threadId);
      const reports = there.messages.find((message) =>
        message.text.includes("Task: SUBAGENT_TASK: bisect the flake"),
      );
      expect(reports?.role).toBe("assistant");
      expect(reports?.text).toContain("(interrupted)");
      const branch = `t3code/moved/${moved.handoffId.slice(0, 8)}/1-sub-bisect`;
      expect(there.thread.movedSubagentBranches).toEqual([branch]);
      const first = (yield* Ref.get(turns)).find((turn) => turn.threadId === moved.threadId);
      expect(first?.text).toContain(`${branch} (Git LFS pointers)`);
      expect(first?.text).toContain("LFS endpoint already trusted on this machine");
      expect(first?.text).toContain("LOG_RESULT");
      expect(first?.text).toContain("SUBAGENT_TASK");
      expect(first?.text).toContain("NEWEST_RESULT");
      expect(first?.text).toContain("LAPTOP_QUESTION");
      expect(first?.text).toContain("LAPTOP_ANSWER");
      const summary = there.contextHandoffs[0]?.summaryText;
      expect(summary).toContain("LAPTOP_QUESTION");
      expect(summary).toContain("LAPTOP_ANSWER");
      const history = there.messages.map((message) => message.text).join("\n");
      expect(history).toContain("Check log 0 for retries");
      expect(history).toContain("LOG_RESULT 0 found retries");
      expect(reports?.text).toContain(`here as the branch ${branch}, whose last commit holds`);
      expect((yield* git(boxRepo, ["show", `${branch}:bisect.md`])).trim()).toBe(
        "# first bad commit",
      );
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

it.live("moves only this No project folder and resumes once after a lost reply", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-scratch-handoff-" });
      const scratch = path.join(root, "laptop-state", "scratch");
      const folder = path.join(scratch, "login");
      yield* fs.makeDirectory(path.join(folder, "results"), { recursive: true });
      yield* fs.writeFileString(path.join(folder, "results", "notes.md"), "# findings");
      yield* fs.writeFileString(path.join(folder, ".gitignore"), "private.txt");
      yield* fs.writeFileString(path.join(folder, "private.txt"), "private");
      yield* fs.writeFileString(path.join(scratch, "other-thread.txt"), "other");
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const boxState = path.join(root, "box-state");
      const b = yield* serveBox(root, boxState, turns, []);
      const a = yield* makeLaptop(
        path.join(root, "laptop"),
        turns,
        undefined,
        yield* Ref.make(2),
        undefined,
        [projectAt("project:laptop", scratch)],
      );
      yield* seedThread(a, folder);
      // Link and move needs the transfer kind before the first machine is linked.
      expect(yield* a.handoff.options(threadId)).toEqual({ scratch: true, options: [] });
      const checkout = path.join(scratch, "checkout");
      yield* fs.makeDirectory(checkout);
      yield* git(checkout, ["init", "--quiet", "--initial-branch=main"]);
      yield* git(checkout, ["commit", "--quiet", "--allow-empty", "-m", "initial"]);
      const checkoutId = ThreadId.make("thread:checkout");
      yield* createThread(a, checkout, checkoutId);
      expect((yield* a.handoff.options(checkoutId)).scratch).toBe(false);
      yield* linkTo(a.links, b, "auto");
      expect((yield* a.handoff.options(threadId)).options).toEqual([
        { environmentId: box.environmentId, label: "Box", projectId: null, reason: null },
      ]);
      const link = path.join(folder, "hardlink");
      yield* fs.link(path.join(folder, "results", "notes.md"), link);
      const refused = yield* Effect.flip(
        a.handoff.start({ threadId, environmentId: box.environmentId }),
      );
      expect(refused.reason).toBe("refused");
      expect((yield* a.orchestrator.getThreadProjection(threadId)).thread.handoff?.state).toBe(
        "failed",
      );
      yield* fs.remove(link);
      const unconfirmed = yield* Effect.flip(
        a.handoff.start({ threadId, environmentId: box.environmentId }),
      );
      expect(unconfirmed).toMatchObject({ reason: "failed", confirming: true });
      yield* fs.remove(folder, { recursive: true });
      yield* a.handoff.settle(threadId);
      const moved = (yield* a.orchestrator.getThreadProjection(threadId)).thread.handoff;
      expect(moved?.state).toBe("departed");
      if (moved?.state !== "departed") return;
      const there = yield* idle(b.orchestrator, moved.threadId);
      expect(there.thread.runtimeMode).toBe("auto");
      expect(there.messages.some((message) => message.text.includes("LAPTOP_QUESTION"))).toBe(true);
      const cwd = there.thread.worktreePath!;
      const destination = path.join(boxState, "scratch");
      expect(path.dirname(cwd)).toBe(destination);
      expect(yield* fs.readDirectory(destination)).toEqual([path.basename(cwd)]);
      expect(yield* fs.readFileString(path.join(cwd, "results", "notes.md"))).toBe("# findings");
      expect(yield* fs.exists(path.join(cwd, "private.txt"))).toBe(false);
      expect(yield* fs.exists(path.join(cwd, "other-thread.txt"))).toBe(false);
      expect(there.runs).toHaveLength(1);
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

it.live(
  "a quiet move waits for the running turn, brings the files and the chosen model, and starts no turn there",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-quiet-handoff-" });
        const scratch = path.join(root, "laptop-state", "scratch");
        const folder = path.join(scratch, "login");
        yield* fs.makeDirectory(folder, { recursive: true });
        yield* fs.writeFileString(path.join(folder, "notes.md"), "# findings");
        const here = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const there = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        yield* fs.makeDirectory(path.join(root, "laptop"));
        const b = yield* serveBox(root, path.join(root, "box-state"), there, []);
        const release = yield* Deferred.make<void>();
        const a = yield* makeLaptop(
          path.join(root, "laptop"),
          here,
          Deferred.await(release),
          undefined,
          undefined,
          [projectAt("project:laptop", scratch)],
        );
        yield* linkTo(a.links, b, "full-access");
        yield* a.handoff.start_();
        yield* createThread(a, folder);
        yield* a.orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make("command:send:quiet"),
          threadId,
          messageId: MessageId.make("message:quiet:1"),
          text: "LAPTOP_QUESTION: why does the login test flake?",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        });
        yield* until(a.orchestrator, threadId, (projection) =>
          projection.runs.some((run) => run.status === "running"),
        );
        const chosen = { ...modelSelection, model: "gpt-5.4-mini" };
        const waiting = yield* a.handoff.start({
          threadId,
          environmentId: box.environmentId,
          quiet: { modelSelection: chosen },
        });
        expect(waiting.state).toBe("pending");
        yield* Deferred.succeed(release, undefined);
        const moved = (yield* until(a.orchestrator, threadId, (projection) =>
          ["departed", "failed"].includes(projection.thread.handoff?.state ?? ""),
        )).thread.handoff;
        expect(moved).toMatchObject({ state: "departed" });
        if (moved?.state !== "departed") return;
        const arrived = yield* b.orchestrator.getThreadProjection(moved.threadId);
        expect(arrived.runs).toEqual([]);
        expect(yield* Ref.get(there)).toEqual([]);
        expect(arrived.thread.modelSelection).toEqual(chosen);
        expect(arrived.thread.runtimeMode).toBe("full-access");
        expect(arrived.messages.map((message) => message.text)).toContain(
          "LAPTOP_QUESTION: why does the login test flake?",
        );
        expect(yield* fs.readFileString(path.join(arrived.thread.worktreePath!, "notes.md"))).toBe(
          "# findings",
        );
      }),
    ).pipe(Effect.provide(layerTestHost)),
);

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
const agentIn = (driver: string, model: string) => ({
  driver,
  injectsHistory: driver === "codex",
  modelSelection: { instanceId: ProviderInstanceId.make(`gw-workspace-${driver}`), model },
});
const IN_PI = agentIn("pi", "gw_workspace/qwen3-coder");

it.live.each([
  { version: "the same version", agent: IN_PI },
  { version: "an older one", agent: IN_PI },
  { version: "the same version", agent: agentIn("claudeAgent", "claude-sonnet") },
  { version: "the same version", agent: agentIn("codex", "gpt") },
  { version: "the same version", agent: agentIn("antigravity", "gemini") },
  { version: "the same version", agent: agentIn("opencode", "gw_workspace/qwen3-coder") },
])(
  "a chat goes on in $agent.driver of $version, which can open its messages' files",
  ({ version, agent }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-files-handoff-" });
        const scratch = path.join(root, "laptop-state", "scratch");
        const folder = path.join(scratch, "login");
        yield* fs.makeDirectory(folder, { recursive: true });
        yield* fs.writeFileString(path.join(folder, ".env"), "SECRET=1");
        const here = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const there = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        yield* fs.makeDirectory(path.join(root, "laptop"));
        const b = yield* serveBox(root, path.join(root, "box-state"), there, [], box, agent);
        const older = version === "an older one";
        const a = yield* makeLaptop(
          path.join(root, "laptop"),
          here,
          undefined,
          undefined,
          undefined,
          [projectAt("project:laptop", scratch)],
          undefined,
          undefined,
          (tool, input) =>
            older && tool === "thread_import" && "messageAttachments" in input
              ? Effect.fail(
                  new OrchestratorMcpFailure({
                    code: "invalid_request",
                    message:
                      "Invalid parameters for tool 'thread_import': Unknown argument \"messageAttachments\". Accepted arguments: source, messages.",
                  }),
                )
              : Effect.void,
        );
        yield* linkTo(a.links, b, "full-access");
        yield* createThread(a, folder);
        const stored = (name: string, mimeType = "image/png") => ({
          type: "image" as const,
          id: ChatAttachmentId.make(createAttachmentId(threadId)!),
          name,
          mimeType,
          sizeBytes: PNG.length,
        });
        const [early, screen, only, gone] = [
          stored("early.png"),
          stored("screen.png", "image/PNG"),
          stored("only.png"),
          stored("gone.png"),
        ];
        const table = {
          type: "file" as const,
          id: ChatAttachmentId.make(createAttachmentId(threadId, ".csv")!),
          name: "table.csv",
          mimeType: "text/csv",
          sizeBytes: PNG.length,
        };
        const fileOf = ({ id, type }: ChatAttachment) => `${id}.${type === "file" ? "csv" : "png"}`;
        yield* fs.makeDirectory(a.attachmentsDir, { recursive: true });
        for (const each of [early, screen, only, table])
          yield* fs.writeFile(path.join(a.attachmentsDir, fileOf(each)), PNG);
        const send = (
          environment: { readonly orchestrator: Orchestrator.OrchestratorV2["Service"] },
          id: ThreadId,
          text: string,
          attachments: ReadonlyArray<ChatAttachment> = [],
        ) =>
          environment.orchestrator
            .dispatch({
              type: "message.dispatch",
              createdBy: "user",
              creationSource: "web",
              commandId: CommandId.make(`command:send:${text}:${attachments[0]?.id}`),
              threadId: id,
              messageId: MessageId.make(`message:${text}:${attachments[0]?.id}`),
              text,
              attachments,
              dispatchMode: { type: "start_immediately" },
            })
            .pipe(Effect.andThen(idle(environment.orchestrator, id)));
        // Too long for what an agent is handed, so its text stays out.
        const long = `LONG_START ${"x".repeat(100_000)}`;
        yield* send(a, threadId, long, [early]);
        yield* send(a, threadId, "LAPTOP_QUESTION: what is on it?", [screen, table, gone]);
        yield* send(a, threadId, "", [only]);

        expect(yield* a.handoff.stays(threadId)).toEqual({
          olderMessages: false,
          attachments: true,
          files: true,
          queued: [],
        });
        const moved = yield* a.handoff.start({
          threadId,
          environmentId: box.environmentId,
          quiet: { modelSelection: agent.modelSelection },
        });
        expect(moved.state).toBe("departed");
        if (moved.state !== "departed") return;
        const arrived = yield* b.orchestrator.getThreadProjection(moved.threadId);
        const asked = arrived.messages.filter((message) => message.role === "user");
        const staysHere = (name: string) => `Image: ${name}, on your computer`;
        expect(asked.map(({ text }) => text)).toEqual(
          older
            ? [
                `${long}\n\n${staysHere("early.png")}`,
                `LAPTOP_QUESTION: what is on it?\n\n${staysHere("gone.png")}\n\n${staysHere("screen.png")}\nFile: table.csv, on your computer`,
                staysHere("only.png"),
              ]
            : [long, `LAPTOP_QUESTION: what is on it?\n\n${staysHere("gone.png")}`, ""],
        );
        expect(yield* fs.exists(path.join(arrived.thread.worktreePath!, ".env"))).toBe(false);
        expect(arrived.messages.map(({ text }) => text).join()).toMatch(
          /These files stayed on your computer.*: \.env\./,
        );
        const taken = asked.flatMap(({ attachments }) => attachments);
        expect(taken.map(({ name }) => name)).toEqual(
          older ? [] : ["early.png", "screen.png", "table.csv", "only.png"],
        );
        for (const each of taken)
          expect(PNG.equals(yield* fs.readFile(path.join(b.attachmentsDir, fileOf(each))))).toBe(
            true,
          );
        // Its uploads are spent, or swept later by an older one, and this computer keeps its own.
        expect(yield* fs.readDirectory(b.attachmentsDir)).toEqual(
          expect.arrayContaining(taken.map(fileOf)),
        );
        expect(yield* fs.readDirectory(b.attachmentsDir)).toHaveLength(older ? 4 : taken.length);
        expect((yield* fs.readDirectory(a.attachmentsDir)).toSorted()).toEqual(
          [early, screen, table, only].map(fileOf).toSorted(),
        );

        expect(yield* Ref.get(there)).toEqual([]);
        yield* send(b, moved.threadId, "BOX_FOLLOW_UP");
        const turns = yield* Ref.get(there);
        expect(turns).toHaveLength(1);
        const given = turns[0]!.text;
        expect(given).toContain("LAPTOP_QUESTION: what is on it?");
        expect(given).toContain("BOX_FOLLOW_UP");
        expect(given).not.toContain("LONG_START");
        for (const each of taken)
          expect(given).toContain(
            `[Attached ${each.type} "${each.name}" is saved at: ${path.join(b.filesDir, fileOf(each))}]`,
          );
        // It reads files as text only, so its images come with the first message, and only once.
        const images = taken.filter(({ type }) => type === "image").map(({ name }) => name);
        const sent = agent.driver === "antigravity" ? images : [];
        expect(turns[0]!.attachments).toEqual(sent);
        yield* send(b, moved.threadId, "BOX_SECOND");
        expect((yield* Ref.get(there)).at(-1)?.attachments).toEqual([]);
        expect(given).toContain(staysHere("gone.png"));
        expect(given).toContain("you cannot open it");
        expect(given).not.toContain(a.attachmentsDir);
      }),
    ).pipe(Effect.provide(layerTestHost)),
);

it.live.each([
  { kind: "folder", when: "replaced", named: ".env.local" },
  { kind: "folder", when: "restarted", named: ".env" },
  { kind: "git", when: "restarted", named: ".env" },
] as const)(
  "the conversation names what the $kind upload it imports left out, $when",
  ({ kind, when, named }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const imports = yield* Ref.make(0);
        const saved =
          yield* Ref.make<OrchestrationV2ThreadProjection["thread"]["handoff"]>(undefined);
        let here: Effect.Success<ReturnType<typeof makeLaptop>> | undefined;
        const setUp = Effect.gen(function* () {
          if (kind === "git") {
            const { root, laptopRepo, boxRepo } = yield* makeRepos;
            return {
              cwd: laptopRepo,
              box: yield* serveBox(boxRepo, path.join(root, "box-state"), turns),
              laptop: [laptopRepo, [projectAt("project:laptop", laptopRepo)]] as const,
            };
          }
          const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-left-out-handoff-" });
          const scratch = path.join(root, "laptop-state", "scratch");
          const cwd = path.join(scratch, "login");
          yield* fs.makeDirectory(cwd, { recursive: true });
          yield* fs.makeDirectory(path.join(root, "laptop"));
          return {
            cwd,
            box: yield* serveBox(root, path.join(root, "box-state"), turns, []),
            laptop: [path.join(root, "laptop"), [projectAt("project:laptop", scratch)]] as const,
          };
        });
        const { cwd, box: b, laptop } = yield* setUp;
        yield* fs.writeFileString(path.join(cwd, ".env"), "SECRET=1");
        const a = yield* makeLaptop(
          laptop[0],
          turns,
          undefined,
          undefined,
          undefined,
          laptop[1],
          undefined,
          undefined,
          (tool) =>
            tool !== "thread_import"
              ? Effect.void
              : Effect.gen(function* () {
                  if ((yield* Ref.getAndUpdate(imports, (count) => count + 1)) > 0) return;
                  if (when === "replaced") {
                    // The folder changed and the other machine lost the first upload.
                    yield* fs
                      .writeFileString(path.join(cwd, ".env.local"), "SECRET=2")
                      .pipe(Effect.orDie);
                    return yield* new OrchestratorMcpFailure({
                      code: "invalid_request",
                      message: HandoffImport.UPLOAD_OWNER_REFUSAL,
                    });
                  }
                  // What a restart finds: the saved upload, and nothing of it in memory.
                  const shown = yield* here!.orchestrator
                    .getThreadProjection(threadId)
                    .pipe(Effect.orDie);
                  yield* Ref.set(saved, shown.thread.handoff);
                  return yield* new OrchestratorMcpFailure({
                    code: "invalid_request",
                    message: "Not now.",
                  });
                }),
        );
        here = a;
        yield* linkTo(a.links, b, "full-access");
        yield* seedThread(a, cwd);
        if (when === "restarted") {
          yield* Effect.flip(a.handoff.start({ threadId, environmentId: box.environmentId }));
          const departing = yield* Ref.get(saved);
          expect(departing).toMatchObject({ state: "departing", confirmingImport: true });
          yield* a.orchestrator.dispatch({
            type: "thread.handoff.update",
            commandId: CommandId.make("command:handoff:restarted"),
            threadId,
            expected: "failed",
            handoff: departing ?? null,
          });
          yield* a.handoff.settle(threadId);
        } else {
          yield* a.handoff.start({ threadId, environmentId: box.environmentId });
        }
        const moved = (yield* a.orchestrator.getThreadProjection(threadId)).thread.handoff;
        expect(moved?.state).toBe("departed");
        if (moved?.state !== "departed") return;
        const arrived = yield* b.orchestrator.getThreadProjection(moved.threadId);
        const notice = arrived.messages.find(({ text }) =>
          text.includes("stayed on your computer"),
        );
        expect(notice?.text.split(": ")[1]?.slice(0, -1).split(", ") ?? []).toContain(named);
      }),
    ).pipe(Effect.provide(layerTestHost)),
);

it.live("a failed move keeps which one it was, and says the other machine didn't answer", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-unanswered-handoff-" });
      const scratch = path.join(root, "laptop-state", "scratch");
      const folder = path.join(scratch, "login");
      yield* fs.makeDirectory(folder, { recursive: true });
      yield* fs.makeDirectory(path.join(root, "laptop"));
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(root, path.join(root, "box-state"), turns, []);
      const a = yield* makeLaptop(
        path.join(root, "laptop"),
        turns,
        undefined,
        undefined,
        undefined,
        [projectAt("project:laptop", scratch)],
        undefined,
        undefined,
        () => Effect.fail(PeerMcpClient.PeerTransportFailure.from({ kind: "sessionNotStarted" })),
      );
      yield* linkTo(a.links, b, "full-access");
      yield* seedThread(a, folder);
      const failure = yield* Effect.flip(
        a.handoff.start({ threadId, environmentId: box.environmentId, quiet: { modelSelection } }),
      );
      expect(failure).toMatchObject({ reason: "failed", unanswered: true });
      expect(failure.confirming).toBeUndefined();
      const { handoff } = (yield* a.orchestrator.getThreadProjection(threadId)).thread;
      expect(handoff).toMatchObject({ state: "failed", quiet: true, unanswered: true });
      if (handoff?.state !== "failed") return;
      expect(handoff.lastError).toBe("The other machine didn’t answer. Try again in a moment.");
      yield* Effect.flip(a.handoff.start({ threadId, environmentId: box.environmentId }));
      const again = (yield* a.orchestrator.getThreadProjection(threadId)).thread.handoff;
      expect(again).toMatchObject({ state: "failed" });
      expect(again).not.toHaveProperty("quiet");

      // More than a move takes: only the newest messages go.
      expect((yield* a.handoff.stays(threadId)).olderMessages).toBe(false);
      yield* a.sink.write({
        events: Array.from({ length: 22 }, (_, index) =>
          ImportedHistory.importedMessageEvents({
            prefix: "test",
            threadId,
            index: index + 100,
            message: {
              role: "user",
              text: "a".repeat(200_000),
              createdAt: "2026-10-01T00:00:00.000Z",
            },
          }),
        ).flat(),
      });
      expect((yield* a.handoff.stays(threadId)).olderMessages).toBe(true);
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

/** The laptop's chat in a folder without Git, so a move there needs no repository. */
const queueingLaptop = Effect.fnUntraced(function* (
  holdTurn: Effect.Effect<void>,
  beforeCall?: Parameters<typeof makeLaptop>[8],
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-queue-handoff-" });
  const scratch = path.join(root, "laptop-state", "scratch");
  const folder = path.join(scratch, "login");
  yield* fs.makeDirectory(folder, { recursive: true });
  yield* fs.makeDirectory(path.join(root, "laptop"));
  const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
  const there = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
  const b = yield* serveBox(root, path.join(root, "box-state"), there, []);
  const a = yield* makeLaptop(
    path.join(root, "laptop"),
    turns,
    holdTurn,
    undefined,
    undefined,
    [projectAt("project:laptop", scratch)],
    undefined,
    undefined,
    beforeCall,
  );
  yield* linkTo(a.links, b, "full-access");
  yield* a.handoff.start_();
  yield* createThread(a, folder);
  const send = (
    text: string,
    type: "start_immediately" | "queue_after_active",
    attachments: ReadonlyArray<ChatAttachment> = [],
  ) =>
    a.orchestrator
      .dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`command:send:${text}`),
        threadId,
        messageId: MessageId.make(text),
        text,
        attachments,
        dispatchMode: { type },
      })
      .pipe(Effect.as(MessageId.make(text)));
  yield* send("LONG", "start_immediately");
  const running = (yield* until(a.orchestrator, threadId, (projection) =>
    projection.providerTurns.some((turn) => turn.status === "running"),
  )).runs[0]!;
  /** Stops the turn, which holds what is queued. */
  const stop = a.orchestrator
    .dispatch({
      type: "run.interrupt",
      commandId: CommandId.make("command:stop"),
      threadId,
      runId: running.id,
      holdQueue: true,
    })
    .pipe(
      Effect.andThen(
        until(a.orchestrator, threadId, ({ runs }) => runs[0]!.status === "interrupted"),
      ),
    );
  const move = (queued?: ReadonlyArray<MessageId>) =>
    a.handoff.start({
      threadId,
      environmentId: box.environmentId,
      quiet: { modelSelection, ...(queued === undefined ? {} : { queued }) },
    });
  const thread = a.orchestrator.getThreadProjection(threadId);
  const queue = thread.pipe(
    Effect.map(({ runs }) =>
      runs.flatMap((run) =>
        run.status === "queued" ? [[run.userMessageId, run.queueHeld === true]] : [],
      ),
    ),
  );
  const arrived = Effect.gen(function* () {
    const { handoff } = (yield* until(a.orchestrator, threadId, (projection) =>
      ["departed", "failed"].includes(projection.thread.handoff?.state ?? ""),
    )).thread;
    if (handoff?.state !== "departed") return yield* Effect.die(handoff);
    expect(yield* Ref.get(there)).toEqual([]);
    const { messages } = yield* b.orchestrator.getThreadProjection(handoff.threadId);
    return messages.filter(({ role }) => role === "user").map(({ text }) => text);
  });
  return { a, turns, send, stop, move, thread, queue, arrived };
});

it.live(
  "a move takes a held queue its user was shown, and refuses one they weren't (core#2258)",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { a, turns, send, stop, move, thread, queue, arrived } = yield* queueingLaptop(
          Effect.never,
        );
        const first = yield* send("FIRST", "queue_after_active");
        const second = yield* send("SECOND", "queue_after_active");
        yield* stop;
        const held = [
          [first, true],
          [second, true],
        ];
        expect(yield* queue).toEqual(held);
        expect((yield* a.handoff.stays(threadId)).queued).toEqual([
          { messageId: first, text: "FIRST", attached: false },
          { messageId: second, text: "SECOND", attached: false },
        ]);

        for (const shown of [undefined, [first]]) {
          expect(yield* Effect.flip(move(shown))).toMatchObject({ code: "message_sent" });
          expect((yield* thread).thread.handoff).toBeUndefined();
          expect(yield* queue).toEqual(held);
        }

        expect((yield* move([first, second])).state).toBe("departed");
        // Nobody sent them, so the conversation there doesn't have them, and they stay readable here.
        expect(yield* arrived).toEqual(["LONG"]);
        expect(yield* queue).toEqual(held);
        expect((yield* a.handoff.stays(threadId)).queued).toHaveLength(2);
        expect(yield* Ref.get(turns)).toHaveLength(1);
      }),
    ).pipe(Effect.provide(layerTestHost)),
);

it.live.each(["before the move", "while the move waits for a reply"])(
  "a message removed from the queue %s doesn't go along, nor do its files (core#2258)",
  (when) =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const releases = yield* Queue.unbounded<void>();
        const imported = yield* Ref.make<object>({});
        const { a, send, stop, move, thread, arrived } = yield* queueingLaptop(
          Queue.take(releases),
          (tool, input) => (tool === "thread_import" ? Ref.set(imported, input) : Effect.void),
        );
        const photo = {
          type: "image" as const,
          id: ChatAttachmentId.make(createAttachmentId(threadId)!),
          name: "removed.png",
          mimeType: "image/png",
          sizeBytes: PNG.length,
        };
        yield* fs.makeDirectory(a.attachmentsDir, { recursive: true });
        yield* fs.writeFile(path.join(a.attachmentsDir, `${photo.id}.png`), PNG);
        const removed = yield* send("REMOVED", "queue_after_active", [photo]);
        const steered = yield* send("STEERED", "queue_after_active");
        const kept = yield* send("KEPT", "queue_after_active");
        const { runs } = yield* thread;
        const runOf = (id: MessageId) => runs.find((run) => run.userMessageId === id)!.id;
        const remove = a.orchestrator.dispatch({
          type: "queued-run.cancel",
          commandId: CommandId.make("command:remove"),
          threadId,
          runId: runOf(removed),
        });
        // Sent into the reply, it was delivered, though its own turn is cancelled like a removed one.
        yield* a.orchestrator.dispatch({
          type: "queued-message.promote-to-steer",
          commandId: CommandId.make("command:steer"),
          threadId,
          queuedRunId: runOf(steered),
          targetRunId: runs[0]!.id,
        });

        if (when === "before the move") {
          yield* stop;
          yield* remove;
          expect(yield* a.handoff.stays(threadId)).toEqual({
            olderMessages: false,
            attachments: false,
            files: false,
            queued: [{ messageId: kept, text: "KEPT", attached: false }],
          });
          expect((yield* move([kept])).state).toBe("departed");
        } else {
          expect((yield* move([removed, kept])).state).toBe("pending");
          yield* remove;
          yield* Queue.offer(releases, undefined);
        }
        expect(yield* arrived).toEqual(["LONG", "STEERED"]);
        expect(yield* Ref.get(imported)).not.toHaveProperty("messageAttachments");
      }),
    ).pipe(Effect.provide(layerTestHost)),
);

it.live("what a rewind discarded doesn't go along (core#2258)", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const releases = yield* Queue.unbounded<void>();
      const imported = yield* Ref.make<object>({});
      const { a, send, move, thread, arrived } = yield* queueingLaptop(
        Queue.take(releases),
        (tool, input) => (tool === "thread_import" ? Ref.set(imported, input) : Effect.void),
      );
      const photo = {
        type: "image" as const,
        id: ChatAttachmentId.make(createAttachmentId(threadId)!),
        name: "removed.png",
        mimeType: "image/png",
        sizeBytes: PNG.length,
      };
      yield* fs.makeDirectory(a.attachmentsDir, { recursive: true });
      yield* fs.writeFile(path.join(a.attachmentsDir, `${photo.id}.png`), PNG);
      const removed = yield* send("REMOVED", "queue_after_active", [photo]);
      const steered = yield* send("STEERED", "queue_after_active");
      const { runs } = yield* thread;
      const runOf = (id: MessageId) => runs.find((run) => run.userMessageId === id)!.id;
      yield* a.orchestrator.dispatch({
        type: "queued-run.cancel",
        commandId: CommandId.make("command:remove"),
        threadId,
        runId: runOf(removed),
      });
      yield* a.orchestrator.dispatch({
        type: "queued-message.promote-to-steer",
        commandId: CommandId.make("command:steer"),
        threadId,
        queuedRunId: runOf(steered),
        targetRunId: runs[0]!.id,
      });
      const ended = (id: MessageId) =>
        until(a.orchestrator, threadId, ({ runs }) =>
          runs.some(
            (run) =>
              run.userMessageId === id && run.status === "completed" && run.checkpointId !== null,
          ),
        );
      yield* Queue.offer(releases, undefined);
      const first = yield* ended(runs[0]!.userMessageId);
      const kept = first.checkpoints.find(({ id }) => id === first.runs[0]!.checkpointId)!;
      const later = yield* send("LATER", "start_immediately");
      yield* Queue.offer(releases, undefined);
      const both = yield* ended(later);
      yield* a.sink.write({
        events: both.runs
          .filter((run) => run.status === "completed")
          .map((run, index) => ({
            type: "subagent.updated",
            threadId,
            id: EventId.make(`event:subagent:${index}`),
            occurredAt: run.requestedAt,
            payload: {
              id: NodeId.make(`node:subagent:${index}`),
              threadId,
              runId: run.id,
              parentNodeId: run.rootNodeId!,
              origin: "provider_native",
              createdBy: "agent",
              driver: first.providerThreads[0]!.driver,
              providerInstanceId: run.providerInstanceId,
              providerThreadId: null,
              childThreadId: null,
              nativeTaskRef: null,
              prompt: `TASK_OF_${run.userMessageId}`,
              title: null,
              model: null,
              status: "completed",
              result: "Done.",
              startedAt: null,
              completedAt: null,
              updatedAt: run.requestedAt,
            },
          })),
      });
      yield* a.orchestrator.dispatch({
        type: "checkpoint.rollback",
        commandId: CommandId.make("command:rewind"),
        threadId,
        checkpointId: kept.id,
        scopeId: kept.scopeId,
        restoreFiles: false,
      });
      yield* until(a.orchestrator, threadId, ({ runs }) =>
        [removed, steered, later].every((id) =>
          runs.some((run) => run.userMessageId === id && run.status === "rolled_back"),
        ),
      );

      expect(yield* a.handoff.stays(threadId)).toMatchObject({ files: false, queued: [] });
      expect((yield* move([])).state).toBe("departed");
      expect(yield* arrived).toEqual(["LONG", "STEERED"]);
      const sent = yield* Ref.get(imported);
      expect(sent).not.toHaveProperty("messageAttachments");
      expect(JSON.stringify(sent)).toContain("TASK_OF_LONG");
      expect(JSON.stringify(sent)).not.toContain("TASK_OF_LATER");
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

it.live("a move that fails leaves the queue as it was (core#2258)", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const releases = yield* Queue.unbounded<void>();
      const { a, send, stop, move, thread, queue } = yield* queueingLaptop(
        Queue.take(releases),
        () => Effect.fail(PeerMcpClient.PeerTransportFailure.from({ kind: "sessionNotStarted" })),
      );
      const held = yield* send("HELD", "queue_after_active");
      yield* stop;
      expect(yield* Effect.flip(move([held]))).toMatchObject({ unanswered: true });
      expect((yield* thread).thread.handoff).toMatchObject({ state: "failed", quiet: true });
      expect(yield* queue).toEqual([[held, true]]);

      // One that would have gone out after the reply still does.
      yield* a.orchestrator.dispatch({
        type: "queue.resume",
        commandId: CommandId.make("command:resume"),
        threadId,
      });
      yield* until(a.orchestrator, threadId, ({ runs }) =>
        runs.some((run) => run.userMessageId === held && run.status === "running"),
      );
      const next = yield* send("NEXT", "queue_after_active");
      expect((yield* move([next])).state).toBe("pending");
      yield* Queue.offer(releases, undefined);
      yield* until(a.orchestrator, threadId, ({ runs }) =>
        runs.some((run) => run.userMessageId === next && run.status === "running"),
      );
      expect((yield* thread).thread.handoff).toMatchObject({ state: "failed", quiet: true });
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

it.live(
  "a move that waits for a reply takes the queue behind it, unless a message is sent (core#2258)",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const releases = yield* Queue.unbounded<void>();
        const { a, turns, send, move, thread, queue, arrived } = yield* queueingLaptop(
          Queue.take(releases),
        );
        const release = Queue.offer(releases, undefined);
        const starts = (id: MessageId) =>
          until(
            a.orchestrator,
            threadId,
            ({ thread, runs }) =>
              thread.handoff === undefined &&
              runs.some((run) => run.userMessageId === id && run.status === "running"),
          );
        const first = yield* send("FIRST", "queue_after_active");
        expect((yield* move([first])).state).toBe("pending");
        // Sent after they chose to move: it keeps the chat here, and the queue goes on.
        const later = yield* send("LATER", "queue_after_active");
        yield* release;
        yield* starts(first);
        // One they were shown has gone out since.
        expect(yield* Effect.flip(move([first, later]))).toMatchObject({ code: "message_sent" });
        expect((yield* thread).thread.handoff).toBeUndefined();

        expect((yield* move([later])).state).toBe("pending");
        yield* release;
        expect(yield* arrived).toEqual(["LONG", "FIRST"]);
        expect(yield* queue).toEqual([[later, true]]);
        expect(yield* Ref.get(turns)).toHaveLength(2);
      }),
    ).pipe(Effect.provide(layerTestHost)),
);

it.live("a thread outside git does not arrive without its files", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-thread-handoff-" });
      const laptopFolder = path.join(root, "laptop-scratch");
      const boxFolder = path.join(root, "box-scratch");
      yield* fileSystem.makeDirectory(laptopFolder);
      yield* fileSystem.makeDirectory(boxFolder);
      yield* fileSystem.writeFileString(path.join(laptopFolder, "notes.md"), "# findings\n");
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxFolder, path.join(root, "box-state"), turns);
      const a = yield* makeLaptop(laptopFolder, turns);
      yield* linkTo(a.links, b, "full-access");
      yield* seedThread(a, laptopFolder);

      // The picker offers no destination it would refuse once accepted.
      expect((yield* a.handoff.options(threadId)).options).toEqual([
        {
          environmentId: box.environmentId,
          label: "Box",
          projectId: null,
          reason: "This thread's folder is not a Git repository with a commit, so it cannot move.",
        },
      ]);
      const started = yield* Effect.result(
        a.handoff.start({
          threadId,
          environmentId: box.environmentId,
          projectId: ProjectId.make("project:box"),
        }),
      );
      const moved = (yield* a.orchestrator.getThreadProjection(threadId)).thread.handoff;
      // Either the move is refused, or the thread arrives with the folder's files.
      if (moved?.state !== "departed") {
        expect(started._tag).toBe("Failure");
        return;
      }
      const there = yield* idle(b.orchestrator, moved.threadId);
      const cwd = there.thread.worktreePath ?? boxFolder;
      expect(yield* fileSystem.exists(path.join(cwd, "notes.md"))).toBe(true);
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

it.live("a thread in a folder without Git moves to the folder's copy with its conversation", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-thread-handoff-" });
      const laptopFolder = path.join(root, "laptop-docs");
      const boxFolder = path.join(root, "box-docs");
      const otherFolder = path.join(root, "box-other");
      for (const folder of [laptopFolder, boxFolder, otherFolder])
        yield* fileSystem.makeDirectory(folder);
      yield* fileSystem.writeFileString(path.join(laptopFolder, "Plan.txt"), "plan\n");
      const here = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const there = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const copy = ProjectId.make("project:box");
      const b = yield* serveBox(boxFolder, path.join(root, "box-state"), there, [
        projectAt("project:box", boxFolder),
        projectAt("project:other", otherFolder),
      ]);
      const a = yield* makeLaptop(
        laptopFolder,
        here,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        copy,
      );
      yield* linkTo(a.links, b, "full-access");
      yield* seedThread(a, laptopFolder, null);
      const move = (projectId: ProjectId) =>
        a.handoff.start({
          threadId,
          environmentId: box.environmentId,
          projectId,
          quiet: { modelSelection },
        });

      // Any other project there has none of the files.
      yield* move(ProjectId.make("project:other")).pipe(Effect.flip);
      yield* a.handoff.cancel({ threadId });
      const moved = yield* move(copy);
      if (moved.state !== "departed") return expect(moved.state).toBe("departed");
      const { thread, messages } = yield* b.orchestrator.getThreadProjection(moved.threadId);
      expect(thread).toMatchObject({ projectId: copy, worktreePath: null });
      expect(messages.map(({ text }) => text).join()).toContain("LAPTOP_QUESTION");
      // The copy has its own way to the files.
      expect(yield* fileSystem.readDirectory(boxFolder)).toEqual([]);
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

/** A second repository each side's project tracks beside its root, cloned from one origin. */
const makeLib = (root: string) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const libOrigin = path.join(root, "lib-origin.git");
    const libSeed = path.join(root, "lib-seed");
    const laptopLib = path.join(root, "laptop-lib");
    const boxLib = path.join(root, "box-lib");
    yield* fileSystem.makeDirectory(libSeed);
    yield* git(root, ["init", "--quiet", "--bare", "--initial-branch=main", libOrigin]);
    yield* git(libSeed, ["init", "--quiet", "--initial-branch=main"]);
    yield* fileSystem.writeFileString(path.join(libSeed, "lib.ts"), "export const lib = 1;\n");
    yield* git(libSeed, ["add", "."]);
    yield* git(libSeed, ["commit", "--quiet", "-m", "start"]);
    yield* git(libSeed, ["push", "--quiet", libOrigin, "main"]);
    yield* git(root, ["clone", "--quiet", libOrigin, laptopLib]);
    yield* git(root, ["clone", "--quiet", libOrigin, boxLib]);
    return { laptopLib, boxLib };
  });

const trackLib = (project: Project, lib: string): Project => ({
  ...project,
  trackedFolders: [{ path: lib, name: "lib" }],
});

it.live("a thread does not arrive without the edits in its project's tracked repositories", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root, laptopRepo, boxRepo } = yield* makeRepos;
      const { laptopLib, boxLib } = yield* makeLib(root);

      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns, [
        trackLib(projectAt("project:box", boxRepo), boxLib),
      ]);
      const a = yield* makeLaptop(laptopRepo, turns, undefined, undefined, undefined, [
        trackLib(projectAt("project:laptop", laptopRepo), laptopLib),
      ]);
      yield* linkTo(a.links, b, "full-access");
      yield* seedThread(a, laptopRepo);
      yield* fileSystem.writeFileString(
        path.join(laptopLib, "lib.ts"),
        "export const lib = 'SIBLING_EDIT';\n",
      );

      const started = yield* Effect.result(
        a.handoff.start({
          threadId,
          environmentId: box.environmentId,
          projectId: ProjectId.make("project:box"),
        }),
      );
      const moved = (yield* a.orchestrator.getThreadProjection(threadId)).thread.handoff;
      // Either the move is refused, or the sibling's edit reaches a checkout on the box.
      if (moved?.state !== "departed") {
        expect(started._tag).toBe("Failure");
        return;
      }
      const boxFiles = yield* fileSystem.readDirectory(root, { recursive: true });
      const carried = yield* Effect.forEach(
        boxFiles.filter(
          (file) => file.endsWith("lib.ts") && !file.startsWith("laptop") && !file.includes(".git"),
        ),
        (file) => fileSystem.readFileString(path.join(root, file)),
      );
      expect(carried.some((text) => text.includes("SIBLING_EDIT"))).toBe(true);
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

it.live("a worktree thread is held to its own task folder's repositories", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root, laptopRepo, boxRepo } = yield* makeRepos;
      const { laptopLib, boxLib } = yield* makeLib(root);
      // The thread's task folder: a worktree of the project folder and one of the tracked lib.
      const taskRoot = path.join(root, "task");
      const taskApp = path.join(taskRoot, "app");
      const taskLib = path.join(taskRoot, "lib");
      yield* git(laptopRepo, ["worktree", "add", "--quiet", "-b", "t3/task", taskApp]);
      yield* git(laptopLib, ["worktree", "add", "--quiet", "-b", "t3/task", taskLib]);
      const taskFolder: TaskFolder = {
        root: taskRoot,
        projectId: ProjectId.make("project:laptop"),
        projectRoot: laptopRepo,
        anchor: root,
        projectPath: taskApp,
        projectIsWorktree: true,
        repositories: [{ repositoryPath: laptopLib, worktreePath: taskLib, name: "lib" }],
      };

      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns, [
        trackLib(projectAt("project:box", boxRepo), boxLib),
      ]);
      const a = yield* makeLaptop(
        laptopRepo,
        turns,
        undefined,
        undefined,
        undefined,
        [trackLib(projectAt("project:laptop", laptopRepo), laptopLib)],
        taskFolder,
      );
      yield* linkTo(a.links, b, "full-access");
      yield* seedThread(a, taskApp);
      // Someone else's work in the lib's own checkout is not this thread's to carry.
      yield* fileSystem.writeFileString(path.join(laptopLib, "notes.md"), "unrelated\n");
      yield* fileSystem.writeFileString(
        path.join(taskLib, "lib.ts"),
        "export const lib = 'SIBLING_EDIT';\n",
      );
      const move = a.handoff.start({
        threadId,
        environmentId: box.environmentId,
        projectId: ProjectId.make("project:box"),
      });

      const refused = yield* Effect.flip(move);
      expect(refused.message).toContain("Tracked repository lib has uncommitted changes");
      expect((yield* a.orchestrator.getThreadProjection(threadId)).thread.handoff?.state).not.toBe(
        "departed",
      );

      // A stash is saved work, not a change left in the working tree.
      yield* git(taskLib, ["config", "status.showStash", "true"]);
      yield* git(taskLib, ["stash", "push", "--quiet"]);
      yield* move;
      const departed = yield* until(
        a.orchestrator,
        threadId,
        (projection) => projection.thread.handoff?.state === "departed",
      );
      expect(departed.thread.handoff?.state).toBe("departed");
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

it.live("a thread moved over a limited link stays fenced until its user there adopts it", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, laptopRepo, boxRepo } = yield* makeRepos;
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns);
      const a = yield* makeLaptop(laptopRepo, turns);
      yield* linkTo(a.links, b, "auto");
      yield* seedThread(a, laptopRepo);
      yield* git(laptopRepo, ["checkout", "--quiet", "-b", "fix/login"]);

      const moved = yield* a.handoff.start({ threadId, environmentId: box.environmentId });
      if (moved.state !== "departed") return yield* Effect.die("not departed");
      const origin = b.orchestrator
        .getThreadProjection(moved.threadId)
        .pipe(Effect.map((projection) => projection.thread.linkOrigin));
      // The box cannot tell that a person accepted the move, so the link's fence holds.
      const arrived = yield* origin;
      // The thread ran in full access on the laptop; here it gets the most its link allows.
      expect((yield* b.orchestrator.getThreadProjection(moved.threadId)).thread.runtimeMode).toBe(
        "auto",
      );
      expect(arrived?.access).toBe("auto");
      expect(arrived !== undefined && linkOriginIsFenced(arrived)).toBe(true);

      const adopt = b.orchestrator.dispatch({
        type: "thread.link-origin.adopt",
        commandId: CommandId.make("command:adopt"),
        threadId: moved.threadId,
      });
      yield* adopt;
      const adopted = yield* origin;
      expect(adopted).toMatchObject({ access: "auto", adopted: true });
      expect(adopted !== undefined && linkOriginIsFenced(adopted)).toBe(false);
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

it.live("a thread still held to a limited link cannot be moved on until it is adopted", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, laptopRepo, boxRepo } = yield* makeRepos;
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns);
      const a = yield* makeLaptop(laptopRepo, turns);
      // The link onward is broader than the one this thread came in over.
      yield* linkTo(a.links, b, "full-access");
      yield* a.orchestrator.dispatch({
        type: "thread.create",
        createdBy: "agent",
        creationSource: "mcp",
        commandId: CommandId.make("command:create:fenced"),
        threadId,
        projectId: ProjectId.make("project:laptop"),
        title: "Came over a limited link",
        modelSelection,
        runtimeMode: "auto",
        interactionMode: "default",
        branch: null,
        worktreePath: laptopRepo,
        linkOrigin: { sessionId: "session-elsewhere", label: "Elsewhere", access: "auto" },
      });

      const refused = yield* a.handoff
        .start({ threadId, environmentId: box.environmentId })
        .pipe(Effect.flip);
      expect(refused.message).toContain("started over a limited link");
      expect((yield* a.orchestrator.getThreadProjection(threadId)).thread.handoff).toBeUndefined();

      yield* a.orchestrator.dispatch({
        type: "thread.link-origin.adopt",
        commandId: CommandId.make("command:adopt:fenced"),
        threadId,
      });
      const moved = yield* a.handoff.start({ threadId, environmentId: box.environmentId });
      expect(moved.state).toBe("departed");
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

it.live("a move refused because the branch diverged releases the source thread", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root, laptopRepo, boxRepo } = yield* makeRepos;
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns);
      const a = yield* makeLaptop(laptopRepo, turns);
      yield* linkTo(a.links, b, "full-access");
      yield* seedThread(a, laptopRepo);
      // The box has its own commit on the branch the laptop's thread is on.
      yield* git(laptopRepo, ["checkout", "--quiet", "-b", "fix/login"]);
      yield* fileSystem.writeFileString(
        path.join(laptopRepo, "app.ts"),
        "export const version = 2;\n",
      );
      yield* git(laptopRepo, ["commit", "--quiet", "-am", "laptop fix"]);
      yield* git(boxRepo, ["checkout", "--quiet", "-b", "fix/login"]);
      yield* fileSystem.writeFileString(path.join(boxRepo, "box.ts"), "export const b = 1;\n");
      yield* git(boxRepo, ["add", "."]);
      yield* git(boxRepo, ["commit", "--quiet", "-m", "box fix"]);
      yield* git(boxRepo, ["checkout", "--quiet", "main"]);

      const failed = yield* a.handoff
        .start({ threadId, environmentId: box.environmentId })
        .pipe(Effect.flip);
      expect(failed.message).toContain("commits the handed-off work lacks");
      const here = yield* a.orchestrator.getThreadProjection(threadId);
      expect(here.thread.handoff).toMatchObject({ state: "failed" });
      // Released: the thread takes turns here again.
      yield* a.orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("command:send:after-failure"),
        threadId,
        messageId: MessageId.make("message:after-failure"),
        text: "Keep going here then.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      // Nothing was created on the box.
      expect(
        (yield* b.orchestrator.getShellSnapshot()).threads.filter((shell) =>
          shell.title.includes("Flaky"),
        ),
      ).toEqual([]);
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

it.live("a refused retry of a move whose import reply was lost releases the source thread", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root, laptopRepo, boxRepo } = yield* makeRepos;
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns);
      const a = yield* makeLaptop(laptopRepo, turns);
      yield* linkTo(a.links, b, "full-access");
      yield* seedThread(a, laptopRepo);
      // The box has its own commit on the branch, so it refuses every import.
      yield* git(laptopRepo, ["checkout", "--quiet", "-b", "fix/login"]);
      yield* fileSystem.writeFileString(path.join(laptopRepo, "app.ts"), "export const v = 2;\n");
      yield* git(laptopRepo, ["commit", "--quiet", "-am", "laptop fix"]);
      yield* git(boxRepo, ["checkout", "--quiet", "-b", "fix/login"]);
      yield* fileSystem.writeFileString(path.join(boxRepo, "box.ts"), "export const b = 1;\n");
      yield* git(boxRepo, ["add", "."]);
      yield* git(boxRepo, ["commit", "--quiet", "-m", "box fix"]);
      yield* git(boxRepo, ["checkout", "--quiet", "main"]);
      // What an earlier attempt whose import reply was lost leaves behind.
      yield* a.orchestrator.dispatch({
        type: "thread.handoff.update",
        commandId: CommandId.make("command:handoff:fenced"),
        threadId,
        expected: null,
        handoff: {
          state: "departing",
          handoffId: "fenced-move",
          environmentId: box.environmentId,
          label: "Box",
          projectId: ProjectId.make("project:box"),
          confirmingImport: true,
        },
      });

      yield* a.handoff.start_();
      yield* until(a.orchestrator, threadId, ({ thread }) => thread.handoff?.state === "failed");
      expect(
        (yield* b.orchestrator.getShellSnapshot()).threads.filter((shell) =>
          shell.title.includes("Flaky"),
        ),
      ).toEqual([]);

      // Dismissing the failure clears it on the thread, so it closes on every client.
      yield* a.handoff.cancel({ threadId, handoffId: "fenced-move" });
      expect((yield* a.orchestrator.getThreadProjection(threadId)).thread.handoff).toBeUndefined();
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

it.live("a move a restart left on an archived thread settles once it is unarchived", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, laptopRepo, boxRepo } = yield* makeRepos;
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns);
      const a = yield* makeLaptop(laptopRepo, turns);
      yield* linkTo(a.links, b, "full-access");
      yield* createThread(a, laptopRepo);
      yield* a.orchestrator.dispatch({
        type: "thread.handoff.update",
        commandId: CommandId.make("command:handoff:archived"),
        threadId,
        expected: null,
        handoff: {
          state: "departing",
          handoffId: "archived-move",
          environmentId: box.environmentId,
          label: "Box",
          projectId: ProjectId.make("project:box"),
          confirmingImport: true,
        },
      });
      // A move to an environment that is gone fails at once, which marks the sweep's pass.
      const active = ThreadId.make("thread:laptop-active");
      yield* createThread(a, laptopRepo, active);
      yield* a.orchestrator.dispatch({
        type: "thread.handoff.update",
        commandId: CommandId.make("command:handoff:active"),
        threadId: active,
        expected: null,
        handoff: {
          state: "departing",
          handoffId: "active-move",
          environmentId: EnvironmentId.make("environment-gone"),
          label: "Gone",
        },
      });
      yield* a.orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("command:archive"),
        threadId,
      });

      yield* a.handoff.start_();
      yield* until(a.orchestrator, active, ({ thread }) => thread.handoff?.state !== "departing");
      expect((yield* a.orchestrator.getThreadProjection(threadId)).thread.handoff?.state).toBe(
        "departing",
      );
      yield* a.orchestrator.dispatch({
        type: "thread.unarchive",
        commandId: CommandId.make("command:unarchive"),
        threadId,
      });
      yield* until(a.orchestrator, threadId, ({ thread }) => thread.handoff?.state !== "departing");
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

it.live("a stalled upload does not block another thread's accepted move", () =>
  Effect.gen(function* () {
    const nativeFetch = yield* FetchHttpClient.Fetch;
    const uploadStarted = Promise.withResolvers<void>();
    let stalled = false;
    const fetch: typeof nativeFetch = (input, init) => {
      if (
        !stalled &&
        new URL(String(input)).pathname.startsWith(`${ATTACHMENT_UPLOAD_ROUTE_PREFIX}/`)
      ) {
        stalled = true;
        uploadStarted.resolve();
        return new Promise((_, reject) => {
          const signal = init?.signal;
          signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      }
      return nativeFetch(input, init);
    };
    yield* Effect.scoped(
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const { root, laptopRepo, boxRepo, origin, forgeUrl } = yield* makeRepos;
        yield* git(laptopRepo, ["checkout", "-qb", "move-branch"]);
        const healthyRepo = path.join(root, "healthy");
        yield* git(root, ["clone", "--quiet", origin, healthyRepo]);
        yield* git(healthyRepo, ["remote", "set-url", "origin", forgeUrl]);
        yield* git(healthyRepo, ["config", `url.${origin}.insteadOf`, forgeUrl]);
        const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns);
        const healthy = descriptorOf("environment-healthy", "Healthy box");
        const secondServer = yield* Layer.build(Layer.fresh(NodeHttpServer.layerTest));
        const c = yield* serveBox(
          healthyRepo,
          path.join(root, "healthy-state"),
          turns,
          undefined,
          healthy,
        ).pipe(Effect.provideContext(secondServer));
        const releases = yield* Queue.unbounded<void>();
        const a = yield* makeLaptop(laptopRepo, turns, Queue.take(releases));
        yield* linkTo(a.links, b, "full-access");
        yield* linkTo(a.links, c, "full-access");
        yield* a.handoff.start_();

        const acceptDuringTurn = Effect.fnUntraced(function* (
          id: ThreadId,
          environmentId: EnvironmentId,
        ) {
          yield* createThread(a, laptopRepo, id);
          yield* a.orchestrator.dispatch({
            type: "message.dispatch",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make(`command:send:${id}`),
            threadId: id,
            messageId: MessageId.make(`message:${id}`),
            text: "Move this thread after you finish.",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
          });
          yield* until(a.orchestrator, id, (p) => p.runs.some((run) => run.status === "running"));
          yield* a.handoff.propose(
            {
              environmentId: laptop.environmentId,
              requestNamespace: id,
              thread: {
                threadId: id,
                providerSessionId: id,
                providerInstanceId: modelSelection.instanceId,
              },
              client: undefined,
              capabilities: new Set(["orchestration"]),
              issuedAt: 0,
            },
            { environmentId },
          );
          const { turnItems } = yield* a.orchestrator.getThreadProjection(id);
          const card = turnItems.find((item) => item.type === "handoff_request");
          if (card === undefined) return yield* Effect.die("No move card");
          const move = yield* a.handoff.start({
            threadId: id,
            environmentId,
            projectId: ProjectId.make("project:box"),
            turnItemId: card.id,
          });
          expect(move.state).toBe("pending");
          yield* Queue.offer(releases, undefined);
        });

        yield* acceptDuringTurn(threadId, box.environmentId);
        yield* Effect.promise(() => uploadStarted.promise);
        const second = ThreadId.make("thread:laptop-other");
        yield* acceptDuringTurn(second, healthy.environmentId);
        yield* idle(a.orchestrator, second);
        yield* until(a.orchestrator, second, (p) => p.thread.handoff?.state === "departed").pipe(
          Effect.timeoutOption("10 seconds"),
        );
        const { thread } = yield* a.orchestrator.getThreadProjection(second);
        expect(thread.handoff?.state).toBe("departed");
      }),
    ).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));
  }).pipe(Effect.provide(layerTestHost)),
);

it.live(
  "an agent's move waits for the user to accept and for its turn to end, and a message before then cancels it",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const { root, laptopRepo, boxRepo } = yield* makeRepos;
        yield* git(boxRepo, ["remote", "remove", "origin"]);
        const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns);
        // The laptop's turns stay open until the test lets one finish; each
        // release lets exactly one waiting turn end.
        const releases = yield* Queue.unbounded<void>();
        const hold = Queue.take(releases);
        const releaseTurn = Queue.offer(releases, undefined);
        const a = yield* makeLaptop(laptopRepo, turns, hold);
        yield* linkTo(a.links, b, "full-access");
        yield* a.handoff.start_();
        yield* createThread(a, laptopRepo);
        expect((yield* a.handoff.options(threadId)).options).toMatchObject([
          { environmentId: box.environmentId, projectId: null, projectSelectionRequired: true },
        ]);
        const send = (id: string, text: string) =>
          a.orchestrator.dispatch({
            type: "message.dispatch",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make(`command:send:${id}`),
            threadId,
            messageId: MessageId.make(`message:${id}`),
            text,
            attachments: [],
            dispatchMode: { type: "start_immediately" },
          });
        const handoffState = a.orchestrator
          .getThreadProjection(threadId)
          .pipe(Effect.map((projection) => projection.thread.handoff?.state ?? null));
        // The agent only asks, with a card in its turn; the user answers it in a client.
        const askToMove = a.handoff.propose(
          {
            environmentId: laptop.environmentId,
            requestNamespace: "test",
            thread: {
              threadId,
              providerSessionId: "session",
              providerInstanceId: modelSelection.instanceId,
            },
            client: undefined,
            capabilities: new Set(["orchestration"]),
            issuedAt: 0,
          },
          {
            environmentId: EnvironmentId.make("unlinked-suggestion"),
            continuationPrompt: "SELF_HANDOFF_CONTINUE: run the e2e suite there.",
          },
        );
        const cards = a.orchestrator
          .getThreadProjection(threadId)
          .pipe(
            Effect.map((projection) =>
              projection.turnItems.flatMap((item) =>
                item.type === "handoff_request"
                  ? [{ id: item.id, status: item.handoffStatus }]
                  : [],
              ),
            ),
          );
        const openCard = cards.pipe(
          Effect.map((all) => all.filter((card) => card.status === "pending")),
          Effect.flatMap((open) =>
            open.length === 1 ? Effect.succeed(open[0]!.id) : Effect.die("not one open card"),
          ),
        );
        const accept = Effect.flatMap(openCard, (turnItemId) =>
          a.handoff.start({
            threadId,
            environmentId: box.environmentId,
            projectId: ProjectId.make("project:box"),
            turnItemId,
          }),
        );
        const runTurn = (id: string, text: string) =>
          send(id, text).pipe(
            Effect.andThen(
              until(a.orchestrator, threadId, (projection) =>
                projection.runs.some((run) => run.status === "running"),
              ),
            ),
          );

        // Mid-turn, the agent asks to move: nothing moves yet.
        yield* runTurn("turn-1", "Wrap up and move this to the box.");
        expect(yield* askToMove).toMatchObject({ environmentId: "unlinked-suggestion" });
        expect(yield* handoffState).toBe(null);
        expect((yield* accept).state).toBe("pending");
        expect((yield* cards).map((card) => card.status)).toEqual(["accepted"]);
        const [accepted] = (yield* a.orchestrator.getThreadProjection(threadId)).turnItems.filter(
          (item) => item.type === "handoff_request",
        );
        if (accepted?.runId == null || accepted.nodeId == null) {
          return yield* Effect.die("The accepted card lost its run or node.");
        }
        const lateDecline = yield* Effect.flip(
          a.orchestrator.dispatch({
            type: "handoff_request.record",
            commandId: CommandId.make("command:handoff:late-decline"),
            threadId,
            runId: accepted.runId,
            nodeId: accepted.nodeId,
            turnItemId: accepted.id,
            handoffStatus: "declined",
          }),
        );
        expect(lateDecline).toMatchObject({
          cause: "This request to move the thread was already answered.",
        });
        // An agent the user works through steers the same turn before it ends:
        // new instructions win.
        yield* until(a.orchestrator, threadId, (projection) =>
          projection.providerTurns.some((turn) => turn.status === "running"),
        );
        const running = (yield* a.orchestrator.getThreadProjection(threadId)).runs.find(
          (run) => run.status === "running",
        );
        if (running === undefined) return yield* Effect.die("no running turn");
        yield* a.orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "agent",
          creationSource: "web",
          commandId: CommandId.make("command:send:steer"),
          threadId,
          messageId: MessageId.make("message:steer"),
          text: "Actually, stay here.",
          attachments: [],
          dispatchMode: { type: "steer_active", targetRunId: running.id },
        });
        yield* releaseTurn;
        yield* until(
          a.orchestrator,
          threadId,
          (projection) => projection.thread.handoff === undefined,
        );
        yield* idle(a.orchestrator, threadId);
        expect(yield* handoffState).toBe(null);

        // A message queued behind the turn calls the move off too, and then gets its turn.
        yield* runTurn("turn-queued", "Ask once more.");
        yield* askToMove;
        expect((yield* accept).state).toBe("pending");
        yield* a.orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make("command:send:queued"),
          threadId,
          messageId: MessageId.make("message:queued"),
          text: "Do this here instead.",
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
        });
        yield* releaseTurn;
        yield* until(
          a.orchestrator,
          threadId,
          (projection) =>
            projection.thread.handoff === undefined &&
            projection.runs.some(
              (run) => run.userMessageId === "message:queued" && run.status === "running",
            ),
        );
        yield* releaseTurn;
        yield* idle(a.orchestrator, threadId);

        // Declined, the thread stays and the card cannot be answered again. A newer ask
        // replaces one still open.
        yield* runTurn("turn-2", "Ask again.");
        yield* askToMove;
        const declined = yield* openCard;
        yield* a.handoff.cancel({ threadId, turnItemId: declined });
        const rejectedMove = yield* Effect.flip(
          a.orchestrator.dispatch({
            type: "thread.handoff.update",
            commandId: CommandId.make("command:handoff:declined"),
            threadId,
            expected: null,
            handoff: {
              state: "pending",
              handoffId: "declined-move",
              environmentId: box.environmentId,
              label: "Box",
              projectId: ProjectId.make("project:box"),
              acceptedAt: "2026-01-01T00:00:00.000Z",
            },
            acceptRequestId: declined,
          }),
        );
        expect(rejectedMove).toMatchObject({
          cause: "This request to move the thread was already answered.",
        });
        expect(yield* handoffState).toBe(null);
        expect(
          yield* Effect.flip(a.handoff.cancel({ threadId, turnItemId: declined })),
        ).toMatchObject({ reason: "refused" });
        yield* askToMove;
        yield* askToMove;
        expect((yield* cards).map((card) => card.status)).toEqual([
          "accepted",
          "accepted",
          "declined",
          "cancelled",
          "pending",
        ]);
        // An unanswered ask moves nothing and holds nothing up: the thread still takes turns.
        yield* releaseTurn;
        yield* idle(a.orchestrator, threadId);
        expect(yield* handoffState).toBe(null);
        yield* runTurn("turn-3", "Now move it.");
        // Accepted with nothing after it: it moves once the turn ends.
        expect((yield* accept).state).toBe("pending");
        // Settling it while the turn still runs, as a restart's sweep does, leaves it waiting.
        yield* a.handoff.settle(threadId);
        expect(yield* handoffState).toBe("pending");
        yield* releaseTurn;
        yield* until(
          a.orchestrator,
          threadId,
          (projection) => projection.thread.handoff?.state === "departed",
        );
        const moved = (yield* a.orchestrator.getThreadProjection(threadId)).thread.handoff;
        if (moved?.state !== "departed") return yield* Effect.die("not departed");
        yield* idle(b.orchestrator, moved.threadId);
        // The box's first turn is the agent's own continuation.
        expect((yield* Ref.get(turns)).at(-1)?.text).toContain("SELF_HANDOFF_CONTINUE");
      }),
    ).pipe(Effect.provide(layerTestHost)),
);

it.live("a move accepted while startup recovery runs departs when its turn ends", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, laptopRepo, boxRepo } = yield* makeRepos;
      yield* git(boxRepo, ["remote", "remove", "origin"]);
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns);
      const turnEnds = yield* Deferred.make<void>();
      // The startup sweep stops once it has seen the turn still running.
      const sweepSawTurn = yield* Deferred.make<void>();
      const sweepResumes = yield* Deferred.make<void>();
      const pauseSweep = yield* Ref.make(false);
      const a = yield* makeLaptop(
        laptopRepo,
        turns,
        Deferred.await(turnEnds),
        undefined,
        undefined,
        undefined,
        undefined,
        Ref.getAndSet(pauseSweep, false).pipe(
          Effect.flatMap((pause) =>
            pause
              ? Deferred.succeed(sweepSawTurn, undefined).pipe(
                  Effect.andThen(Deferred.await(sweepResumes)),
                )
              : Effect.void,
          ),
        ),
      );
      yield* linkTo(a.links, b, "full-access");
      yield* createThread(a, laptopRepo);
      yield* a.orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("command:send:startup"),
        threadId,
        messageId: MessageId.make("message:startup"),
        text: "Move this to the box.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      yield* until(a.orchestrator, threadId, (projection) =>
        projection.runs.some((run) => run.status === "running"),
      );
      yield* a.handoff.propose(
        {
          environmentId: laptop.environmentId,
          requestNamespace: "test",
          thread: {
            threadId,
            providerSessionId: "session",
            providerInstanceId: modelSelection.instanceId,
          },
          client: undefined,
          capabilities: new Set(["orchestration"]),
          issuedAt: 0,
        },
        { environmentId: box.environmentId, continuationPrompt: "SELF_HANDOFF_CONTINUE" },
      );
      const card = (yield* a.orchestrator.getThreadProjection(threadId)).turnItems.find(
        (item) => item.type === "handoff_request",
      );
      if (card === undefined) return yield* Effect.die("no card");
      const accepted = yield* a.handoff.start({
        threadId,
        environmentId: box.environmentId,
        projectId: ProjectId.make("project:box"),
        turnItemId: card.id,
      });
      expect(accepted.state).toBe("pending");

      yield* Ref.set(pauseSweep, true);
      // The turn ends after the sweep looked and before the server watches turns end.
      yield* a.handoff.start_();
      yield* Deferred.await(sweepSawTurn);
      yield* Deferred.succeed(turnEnds, undefined);
      // Its checkpoint lands too: that settles the run once more, and a watcher would see it.
      yield* until(a.orchestrator, threadId, (projection) =>
        projection.runs.every((run) => run.checkpointId != null),
      );
      yield* Deferred.succeed(sweepResumes, undefined);
      yield* until(
        a.orchestrator,
        threadId,
        (projection) => projection.thread.handoff?.state === "departed",
      );
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

const encodeTurnItem = Schema.encodeUnknownEffect(OrchestrationV2TurnItem);
/** A move card as clients built before `failure` decode it. */
const decodeBeforeFailure = Schema.decodeUnknownEffect(
  Schema.Struct({
    type: Schema.Literal("handoff_request"),
    handoffStatus: Schema.Literals(["pending", "accepted", "declined", "cancelled"]),
  }),
);

it.live("an agent's accepted move that then fails does not read as accepted", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-thread-handoff-" });
      // A folder with no commit: the move is refused only once it departs.
      const laptopFolder = path.join(root, "laptop-scratch");
      const boxFolder = path.join(root, "box-scratch");
      yield* fileSystem.makeDirectory(laptopFolder);
      yield* fileSystem.makeDirectory(boxFolder);
      yield* git(laptopFolder, ["init", "--quiet", "--initial-branch=main"]);
      yield* fileSystem.writeFileString(path.join(laptopFolder, "notes.md"), "# findings\n");
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxFolder, path.join(root, "box-state"), turns);
      const releases = yield* Queue.unbounded<void>();
      const a = yield* makeLaptop(laptopFolder, turns, Queue.take(releases));
      yield* linkTo(a.links, b, "full-access");
      yield* a.handoff.start_();
      yield* createThread(a, laptopFolder);
      yield* a.orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("command:send:move-fails"),
        threadId,
        messageId: MessageId.make("message:move-fails"),
        text: "Move this to the box.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      yield* until(a.orchestrator, threadId, (projection) =>
        projection.runs.some((run) => run.status === "running"),
      );
      yield* a.handoff.propose(
        {
          environmentId: laptop.environmentId,
          requestNamespace: "test",
          thread: {
            threadId,
            providerSessionId: "session",
            providerInstanceId: modelSelection.instanceId,
          },
          client: undefined,
          capabilities: new Set(["orchestration"]),
          issuedAt: 0,
        },
        { environmentId: box.environmentId },
      );
      const card = a.orchestrator.getThreadProjection(threadId).pipe(
        Effect.map((projection) =>
          projection.turnItems.find((item) => item.type === "handoff_request"),
        ),
        Effect.filterOrElse(
          (item) => item !== undefined,
          () => Effect.die("no card"),
        ),
      );
      expect(
        (yield* a.handoff.start({
          threadId,
          environmentId: box.environmentId,
          projectId: ProjectId.make("project:box"),
          turnItemId: (yield* card).id,
        })).state,
      ).toBe("pending");
      yield* Queue.offer(releases, undefined);
      const failed = yield* until(
        a.orchestrator,
        threadId,
        (projection) => projection.thread.handoff?.state === "failed",
      );
      expect(failed.thread.handoff).toMatchObject({ state: "failed" });
      // The agent that asked reads the card, not the thread's move: it must carry the failure.
      const lastError =
        failed.thread.handoff?.state === "failed" ? failed.thread.handoff.lastError : "";
      expect(yield* card).toMatchObject({ handoffStatus: "accepted", failure: lastError });
      // Clients built before `failure` existed still decode the card: they knew only these statuses.
      const encoded = yield* encodeTurnItem(yield* card);
      expect(yield* decodeBeforeFailure(encoded)).toEqual({
        type: "handoff_request",
        handoffStatus: "accepted",
      });
      // The agent ended its turn waiting for the move, so the failure wakes it.
      const woken = yield* until(a.orchestrator, threadId, (projection) =>
        projection.messages.some((message) => message.notification?.outcome === "failed"),
      );
      expect(
        woken.messages.find((message) => message.notification?.outcome === "failed")?.text,
      ).toContain(lastError);
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

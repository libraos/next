// oxlint-disable effecttsgo/node-builtin-import -- a real relay host's state folder, for tests.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EventId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as NetService from "@t3tools/shared/Net";
import { relayBaseUrl } from "@t3tools/relay-session/route";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Toolkit from "effect/ai/Toolkit";
import * as Tool from "effect/ai/Tool";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClient from "effect/http/HttpClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { vi } from "vite-plus/test";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { ACCOUNT_SECRET_NAME, serializeStoredAccount } from "../gateway/deviceSignIn.ts";
import * as LibraosGateway from "../gateway/LibraosGateway.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import { descriptorOf, servePeer } from "../peer/PeerLinks.testkit.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as FolderCopies from "./folderSync/FolderCopies.ts";
import * as FolderCopyHttp from "./folderSync/folderCopyHttp.ts";
import * as FolderSync from "./folderSync/FolderSync.ts";
import * as PeerRelay from "./relay/peerRelay.ts";
import { startRelayHost } from "./relay/relayHost.ts";
import { withRelayRoute } from "./relay/relayPairing.ts";
import { listRelayDevices, writeRelayConfig } from "./relay/relayStore.ts";
import { startTestRelay, TEST_HOST_ID, TEST_HOST_TOKEN } from "./relay/testRelay.ts";
import * as WorkspacePeerLink from "./WorkspacePeerLink.ts";
import { writeWorkspaceHost } from "./workspaceRelay.ts";

// This computer's server and a cloud workspace whose only address is its relay one: a real relay
// host in front of a real `/mcp` and OAuth.

const laptop = descriptorOf("environment-laptop", "Laptop");
const cloud = descriptorOf("environment-workspace", "Workspace", { folderCopies: true });
const ACCOUNT = { tenantId: "tenant-1", email: "person@example.test" };
const ADDRESS = relayBaseUrl({ hostId: TEST_HOST_ID }).replace(/\/$/, "");
const Answer = Schema.Struct({ answered: Schema.String });
const toolkit = Toolkit.make(
  Tool.make("probe", {
    description: "Answers.",
    success: Answer,
    failure: OrchestratorMcpFailure,
    failureMode: "return",
  }),
);
const tools = McpHttpServer.toolkitRegistration(
  toolkit,
  McpToolAccess.toLayer(toolkit, {
    probe: McpToolAccess.reads(() => Effect.succeed({ answered: "yes" })),
  }),
);
const layerUpload = HttpRouter.add(
  "POST",
  "/test/upload",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    return HttpServerResponse.text(String((yield* request.arrayBuffer).byteLength));
  }),
);

/** A folder's copy, kept in memory: what goes to and fro is the point here, not the disk. */
const makeCopy = () => {
  const files = new Map<string, Uint8Array>();
  const activity = { version: "idle", running: false, ended: [] };
  const hashOf = Effect.fnUntraced(function* (bytes: Uint8Array) {
    return yield* (yield* Digest.Digest).digestHex(Digest.sha256, bytes);
  }, Effect.provide(NodeCrypto.layer));
  const layer = FolderCopyHttp.layerRoutes.pipe(
    Layer.provide(
      Layer.succeed(FolderCopies.FolderCopies, {
        open: () => Effect.succeed({ projectId: ProjectId.make("project:copy"), created: true }),
        // No agent ever works in it.
        activity: (_copy, seen) => (seen === "idle" ? Effect.never : Effect.succeed(activity)),
        manifest: () =>
          Effect.forEach(files, ([path, bytes]) =>
            hashOf(bytes).pipe(Effect.map((hash) => ({ path, hash, size: bytes.length }))),
          ).pipe(Effect.map((held) => ({ activity, files: held, emptyFolders: [], stays: [] }))),
        read: (_copy, asked) =>
          Effect.sync(() => asked.map((head) => ({ head, bytes: files.get(head.path)! }))),
        receive: (_copy, changes) =>
          Effect.sync(() => {
            for (const { head, bytes } of changes) files.set(head.path, bytes.slice());
            return { results: changes.map(() => "done" as const) };
          }),
      }),
    ),
  );
  return { files, layer };
};

const serveWorkspace = Effect.gen(function* () {
  const copy = makeCopy();
  const peer = yield* servePeer(cloud, tools, Layer.merge(layerUpload, copy.layer));
  const stateDir = yield* Effect.acquireRelease(
    Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "workspace-link-"))),
    (dir) => Effect.promise(() => NodeFSP.rm(dir, { recursive: true, force: true })),
  );
  const relay = yield* Effect.acquireRelease(
    Effect.promise(() => startTestRelay()),
    (started) => Effect.promise(() => started.close()),
  );
  yield* Effect.promise(() =>
    writeRelayConfig(stateDir, {
      relayUrl: relay.url,
      token: TEST_HOST_TOKEN,
      hostId: TEST_HOST_ID,
    }),
  );
  /** The workspace's relay host; `save` stops it, as saving the workspace does. */
  const wake = Effect.gen(function* () {
    const connected = relay.nextControl();
    const host = yield* Effect.acquireRelease(
      Effect.sync(() =>
        startRelayHost({
          stateDir,
          target: { host: "127.0.0.1", port: Number(new URL(peer.url).port) },
          backoff: { initialMs: 10, maxMs: 50 },
          pollMs: 50,
        }),
      ),
      (started) => Effect.promise(() => started.stop()),
    );
    yield* Effect.promise(() => connected);
    return { save: Effect.promise(() => host.stop()) };
  });
  const secretsOut: Array<string> = [];
  return {
    peer,
    copy,
    relay,
    wake,
    /** Every device token and code it handed out. */
    secretsOut,
    devices: Effect.promise(() => listRelayDevices(stateDir)),
    pairing: Effect.gen(function* () {
      const code = yield* peer.auth.issuePairingCredential().pipe(Effect.orDie);
      const { relay: route } = yield* withRelayRoute(stateDir)(code);
      secretsOut.push(code.credential, route!.deviceToken);
      return { route: route!, pairingCode: code.credential };
    }),
  };
});

/** This computer's server; the store outlives it, as a restart leaves it. */
const makeLaptop = (secrets: Map<string, Uint8Array>, logs: Array<unknown> = []) =>
  Effect.gen(function* () {
    const changes = yield* PubSub.unbounded<void>();
    const revoked = yield* Queue.unbounded<void>();
    const store = ServerSecretStore.ServerSecretStore.of({
      get: (name) => Effect.sync(() => Option.fromUndefinedOr(secrets.get(name))),
      set: (name, value) =>
        Effect.sync(() => void secrets.set(name, value)).pipe(
          Effect.andThen(
            Effect.suspend(() =>
              keptText(secrets) === "[]" ? Queue.offer(revoked, undefined) : Effect.void,
            ),
          ),
        ),
      remove: (name) => Effect.sync(() => void secrets.delete(name)),
      create: (name, value) => Effect.sync(() => void secrets.set(name, value)),
      getOrCreateRandom: () => Effect.die("unused"),
    });
    const context = yield* Layer.build(
      Layer.merge(PeerMcpClient.layer, WorkspacePeerLink.layer).pipe(
        Layer.provideMerge(PeerLinks.layer),
        Layer.provideMerge(PeerRelay.layerHttpClient),
        Layer.provideMerge(PeerRelay.layer),
        Layer.provideMerge(FetchHttpClient.layer),
        Layer.provideMerge(ServerSettings.layerTest()),
        Layer.provideMerge(Sqlite.layerMemory),
        Layer.provideMerge(Layer.succeed(ServerSecretStore.ServerSecretStore, store)),
        Layer.provide(
          Layer.succeed(LibraosGateway.LibraosGateway, {
            subscribeAccountChanges: PubSub.subscribe(changes),
          } as unknown as LibraosGateway.LibraosGateway["Service"]),
        ),
        Layer.provideMerge(
          Layer.succeed(ServerEnvironment.ServerEnvironment, {
            getEnvironmentId: Effect.succeed(laptop.environmentId),
            getDescriptor: Effect.succeed(laptop),
          }),
        ),
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-workspace-link-" })),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        Layer.provideMerge(
          Logger.layer([
            Logger.make(({ message, cause }) => void logs.push(message, String(cause))),
          ]),
        ),
        Layer.fresh,
      ),
    );
    const link = Context.get(context, WorkspacePeerLink.WorkspacePeerLink);
    return {
      links: Context.get(context, PeerLinks.PeerLinks),
      calls: Context.get(context, PeerMcpClient.PeerMcpClient),
      http: Context.get(context, HttpClient.HttpClient),
      sql: Context.get(context, SqlClient.SqlClient),
      /** Once the workspace dropped the last key this computer held. */
      revoked: Queue.take(revoked),
      accountChanged: PubSub.publish(changes, undefined),
      drop: link.drop(cloud.environmentId),
      ensure: <E>(pairing: Effect.Effect<WorkspacePeerLink.WorkspacePairing, E>) =>
        link.ensure(
          {
            name: "cloud",
            environmentId: cloud.environmentId,
            hostId: TEST_HOST_ID,
            account: WorkspacePeerLink.accountIdOf(ACCOUNT),
          },
          pairing,
        ),
    };
  });

const signedIn = (account: typeof ACCOUNT) =>
  new Map([
    [
      ACCOUNT_SECRET_NAME,
      new TextEncoder().encode(serializeStoredAccount({ keyId: "k", workspace: "", ...account })),
    ],
  ]);
const keptText = (secrets: Map<string, Uint8Array>) =>
  new TextDecoder().decode(secrets.get("peer-relay-keys"));

it.live("makes one link to a workspace, reuses it, and shows its credential nowhere", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const there = yield* serveWorkspace;
      yield* there.wake;
      const secrets = signedIn(ACCOUNT);
      const logs: Array<unknown> = [];
      const here = yield* makeLaptop(secrets, logs);

      yield* here.ensure(there.pairing);
      const answer = yield* here.calls.call({
        environmentId: cloud.environmentId,
        tool: "probe",
        arguments: {},
        limits: { runtimeMode: "full-access", interactionMode: "default" },
        success: Answer,
      });
      expect(answer).toEqual({ answered: "yes" });
      const uploaded = yield* here.http.execute(
        HttpClientRequest.post(`${ADDRESS}/test/upload`).pipe(
          HttpClientRequest.bodyUint8Array(new Uint8Array(3 * 1024 * 1024)),
        ),
      );
      expect(yield* uploaded.text).toBe(String(3 * 1024 * 1024));

      const devices = yield* there.devices;
      yield* here.ensure(Effect.die("a working link needs no new code"));
      expect(yield* there.devices).toEqual(devices);
      expect(devices).toHaveLength(1);

      const listed = yield* here.links.list;
      expect(listed).toMatchObject([
        { environmentId: cloud.environmentId, access: "full-access", status: "reachable" },
      ]);
      const rows = yield* here.sql`SELECT * FROM peer_environment_links`;
      const shown = JSON.stringify([listed, rows, logs]);
      for (const secret of there.secretsOut) expect(shown).not.toContain(secret);
      expect(there.secretsOut).toHaveLength(2);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.live(
  "ends the link here and there, and retries a workspace that was asleep, also after a restart",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const there = yield* serveWorkspace;
        const { save } = yield* there.wake;
        const secrets = signedIn(ACCOUNT);
        const crashed = yield* Effect.scoped(
          Effect.gen(function* () {
            const here = yield* makeLaptop(secrets);
            yield* here.ensure(there.pairing);
            yield* save;
            yield* here.drop;
            expect(yield* here.links.list).toEqual([]);
            // The key is out of use at once, and named only until the workspace dropped it.
            const again = yield* here.ensure(there.pairing).pipe(Effect.flip);
            return again;
          }),
        );
        expect(crashed).toMatchObject({ reason: "unreachable" });
        expect(yield* there.devices).toHaveLength(1);
        expect(keptText(secrets)).toContain('"revoke":true');

        const restarted = yield* makeLaptop(secrets);
        yield* there.wake;
        yield* restarted.revoked;
        expect(yield* there.devices).toEqual([]);
        expect(there.relay.revoked.length).toBeGreaterThan(0);
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.live.each(["signs out", "changes accounts"])("ends the link when the person %s", (how) =>
  Effect.scoped(
    Effect.gen(function* () {
      const there = yield* serveWorkspace;
      yield* there.wake;
      const secrets = signedIn(ACCOUNT);
      const here = yield* makeLaptop(secrets);
      yield* here.ensure(there.pairing);
      // The same account signing in again changes nothing.
      yield* here.accountChanged;
      yield* here.ensure(Effect.die("still linked"));

      if (how === "signs out") secrets.delete(ACCOUNT_SECRET_NAME);
      else
        for (const [name, value] of signedIn({ ...ACCOUNT, email: "other@example.test" }))
          secrets.set(name, value);
      yield* here.accountChanged;
      yield* here.revoked;
      expect(yield* there.devices).toEqual([]);
      expect(yield* here.links.list).toEqual([]);
      expect(yield* there.peer.linkedSessions).toEqual([]);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.live("revokes a key the workspace took though the link then failed", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const there = yield* serveWorkspace;
      yield* there.wake;
      const secrets = signedIn(ACCOUNT);
      const here = yield* makeLaptop(secrets);
      // The workspace's server says it can't hold a linked computer to its limits.
      yield* Ref.set(
        there.peer.descriptor,
        descriptorOf("environment-workspace", "Workspace", { linkFence: false }),
      );
      const failed = yield* here.ensure(there.pairing).pipe(Effect.flip);
      expect(failed).toMatchObject({ _tag: "PeerLinkError", reason: "incompatible" });
      expect(yield* there.devices).toHaveLength(1);
      expect(yield* here.links.list).toEqual([]);

      yield* here.drop;
      yield* here.revoked;
      expect(yield* there.devices).toEqual([]);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.live("at the plan's device limit, links nothing and removes no other device", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const there = yield* serveWorkspace;
      yield* there.wake;
      const secrets = signedIn(ACCOUNT);
      const here = yield* makeLaptop(secrets);
      there.relay.limitDevices(0);
      const refused = yield* here.ensure(there.pairing).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "PeerRelayError", reason: "device-limit" });
      expect(yield* here.links.list).toEqual([]);
      expect(keptText(secrets)).toBe("[]");
      expect(there.relay.revoked).toEqual([]);

      there.relay.limitDevices(null);
      const badCode = there.pairing.pipe(
        Effect.map((pairing) => ({ ...pairing, pairingCode: "NOTACODE2345" })),
      );
      expect(yield* here.ensure(badCode).pipe(Effect.flip)).toMatchObject({ reason: "refused" });
      yield* here.ensure(there.pairing);
      expect(yield* there.devices).toHaveLength(1);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.live("the server as it is wired calls a workspace at its relay address (core#2174)", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const there = yield* serveWorkspace;
      yield* there.wake;
      const home = yield* Effect.acquireRelease(
        Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "server-wiring-"))),
        (dir) => Effect.promise(() => NodeFSP.rm(dir, { recursive: true, force: true })),
      );
      // The person's own agents and settings stay out of it.
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          for (const name of ["HOME", "PATH"]) vi.stubEnv(name, home);
          vi.stubEnv("T3CODE_TELEMETRY_ENABLED", "false");
        }),
        () => Effect.sync(() => vi.unstubAllEnvs()),
      );
      const layerConfig = Layer.effect(
        ServerConfig.ServerConfig,
        Effect.map(ServerConfig.ServerConfig, (config) => ({
          ...config,
          host: "127.0.0.1",
          noBrowser: true,
          startupPresentation: "headless" as const,
          shellEnvironmentPrepared: true,
        })),
      ).pipe(Layer.provide(ServerConfig.layerTest(home, home)));
      const layerHost = Layer.mergeAll(
        layerConfig,
        NetService.layer,
        FetchHttpClient.layer,
        Layer.succeed(FetchHttpClient.Fetch, () => Promise.reject(new Error("offline"))),
      ).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));
      yield* Effect.gen(function* () {
        const store = yield* ServerSecretStore.ServerSecretStore;
        for (const [name, value] of signedIn(ACCOUNT)) yield* store.set(name, value);
        yield* writeWorkspaceHost("cloud", {
          consoleUrl: "https://console.example.test",
          accountEmail: ACCOUNT.email,
          tenantId: ACCOUNT.tenantId,
          hostId: TEST_HOST_ID,
          hostKey: "key",
          environmentId: cloud.environmentId,
          refreshToken: "refresh",
          accessToken: "access",
          accessExpiresAt: 0,
          revoke: "none",
        });
      }).pipe(Effect.provide(ServerSecretStore.layer.pipe(Layer.provide(layerHost))));
      const { layerServer } = yield* Effect.promise(() => import("../serverStartup.ts"));
      const scope = yield* Effect.scope;
      const memoMap = yield* Layer.makeMemoMap;
      yield* Layer.buildWithMemoMap(layerServer.pipe(Layer.provide(layerHost)), memoMap, scope);
      const server = yield* Layer.buildWithMemoMap(
        // oxlint-disable-next-line effecttsgo/unsafe-effect-type-assertion -- built by now: these are the server's own instances, whatever each was built over
        Layer.merge(WorkspacePeerLink.layer, PeerMcpClient.layer).pipe(
          Layer.merge(FolderSync.layer.pipe(Layer.provideMerge(ProjectStore.layer))),
        ) as Layer.Layer<
          | WorkspacePeerLink.WorkspacePeerLink
          | PeerMcpClient.PeerMcpClient
          | FolderSync.FolderSync
          | ProjectStore.ProjectStoreV2
        >,
        memoMap,
        scope,
      );
      yield* Context.get(server, WorkspacePeerLink.WorkspacePeerLink).ensure(
        {
          name: "cloud",
          environmentId: cloud.environmentId,
          hostId: TEST_HOST_ID,
          account: WorkspacePeerLink.accountIdOf(ACCOUNT),
        },
        there.pairing,
      );
      const answer = yield* Context.get(server, PeerMcpClient.PeerMcpClient).call({
        environmentId: cloud.environmentId,
        tool: "probe",
        arguments: {},
        limits: { runtimeMode: "full-access", interactionMode: "default" },
        success: Answer,
      });
      expect(answer).toEqual({ answered: "yes" });

      // A folder goes the same way, with files in both directions (core#2185).
      const folder = NodePath.join(home, "projects", "docs");
      yield* Effect.promise(async () => {
        await NodeFSP.mkdir(folder, { recursive: true });
        await NodeFSP.writeFile(NodePath.join(folder, "Plan.txt"), "plan");
      });
      const projectId = ProjectId.make("project:docs");
      const at = "2026-10-01T00:00:00.000Z";
      yield* Context.get(server, ProjectStore.ProjectStoreV2).apply({
        sequence: 1,
        eventId: EventId.make("event:docs"),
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
          title: "docs",
          workspaceRoot: folder,
          defaultModelSelection: null,
          scripts: [],
          createdAt: at,
          updatedAt: at,
        },
      });
      const sync = Context.get(server, FolderSync.FolderSync);
      const { folderId } = yield* sync.start({ projectId, workspace: "cloud" }, "desktop");
      expect([...there.copy.files.keys()]).toEqual(["Plan.txt"]);
      there.copy.files.set("Report.txt", new Uint8Array(300_000).fill(65));
      expect((yield* sync.bringUpToDate({ folderId })).ready).toBe(true);
      const report = yield* Effect.promise(() => NodeFSP.stat(NodePath.join(folder, "Report.txt")));
      expect(report.size).toBe(300_000);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

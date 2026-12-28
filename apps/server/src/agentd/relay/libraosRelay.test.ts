// oxlint-disable effecttsgo/node-builtin-import -- a computer signed in to LibraOS, the test relay standing in for the Console, and a browser, on real sockets.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import type { ManagedPolicyDocument } from "@t3tools/contracts/managedPolicy";
import { browserDeviceSocketFactory } from "@t3tools/relay-session/device";
import { createRelayRouter, type StoredRelayRoute } from "@t3tools/relay-session/deviceRouter";
import type { Multiplexer } from "@t3tools/relay-session/mux";
import { generateKeyPair } from "@t3tools/relay-session/noise";
import { SessionCloseCode } from "@t3tools/relay-session/session";
import {
  RELAY_ACCOUNT_SESSION_PATH,
  RELAY_SUBPROTOCOL,
  readRelayRouteFromUrl,
  relayBaseUrl,
  relayHostLabel,
} from "@t3tools/relay-session/route";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpClient from "effect/http/HttpClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as NetAddress from "effect/net/NetAddress";
import { WebSocket } from "undici";
import { describe, expect, vi } from "vite-plus/test";
import { WebSocketServer } from "ws";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import { forgetLibraosRelay, turnOnLibraosRelay } from "./libraosRelay.ts";
import { approveRelayDevice, readRelayOverview } from "./relayDevices.ts";
import { startRelayHost, type RelayHost } from "./relayHost.ts";
import * as RelayHostLayer from "./relayHostLayer.ts";
import { addRelayToPairingUrl, withRelayRoute } from "./relayPairing.ts";
import { makeRelayHostRpc } from "./relayHostRpc.ts";
import {
  linkAccountCredential,
  linkRelaySession,
  loadOrCreateHostKey,
  readRelayConfig,
  toBase64Url,
  writeRelayConfig,
  writeRelayPreferences,
} from "./relayStore.ts";
import {
  connectDevice,
  listen,
  startTestRelay,
  TEST_HOST_ID,
  TEST_HOST_TOKEN,
  TEST_SIGN_IN_TOKEN,
} from "./testRelay.ts";

const EPOCH = Date.UTC(2026, 0, 1);
const TEST_ENVIRONMENT_ID = "env-test-laptop";
const TEST_ENVIRONMENT_KEY = NodeCrypto.generateKeyPairSync("ed25519")
  .publicKey.export({ type: "spki", format: "pem" })
  .toString();
const LABEL = relayHostLabel(TEST_HOST_ID)!;
const HOSTED_APP = "https://next.example";
/** An administrator's policy that keeps clients on this computer. */
const REMOTE_CLIENTS_OFF: ManagedPolicyDocument = {
  schemaVersion: 1,
  organization: "Example Corp",
  limits: { clients: ["desktop", "local-browser"] },
};

const startLocalServer = async () => {
  const requests: Array<{ readonly method: string; readonly url: string }> = [];
  const server = NodeHttp.createServer((request, response) => {
    requests.push({ method: request.method!, url: request.url! });
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      response.writeHead(201, { "content-type": "text/plain" });
      response.end(Buffer.concat(chunks));
    });
  });
  const wss = new WebSocketServer({ server, path: "/ws" });
  wss.on("connection", (ws) => ws.on("message", (data: Buffer) => ws.send(data.toString())));
  const port = await listen(server);
  return {
    port,
    requests,
    close: async () => {
      for (const client of wss.clients) client.terminate();
      await new Promise((resolve) => server.close(resolve));
    },
  };
};

// A browser's WebSocket: a URL and subprotocols, never headers.
class HeaderlessWebSocket extends WebSocket {}

interface Fixture {
  readonly stateDir: string;
  readonly relay: Awaited<ReturnType<typeof startTestRelay>>;
  readonly local: Awaited<ReturnType<typeof startLocalServer>>;
  readonly hosts: Array<RelayHost>;
}

const fixture = Effect.acquireRelease(
  Effect.promise(async () => ({
    baseDir: await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "libraos-relay-")),
    relay: await startTestRelay(),
    local: await startLocalServer(),
    hosts: [] as Array<RelayHost>,
  })),
  (made) =>
    Effect.promise(async () => {
      for (const host of made.hosts) await host.stop();
      await made.relay.close();
      await made.local.close();
      await NodeFSP.rm(made.baseDir, { recursive: true, force: true });
    }),
);

const withFixture = <A, E>(
  test: (
    made: Fixture,
  ) => Effect.Effect<
    A,
    E,
    | ServerSecretStore.ServerSecretStore
    | ServerConfig.ServerConfig
    | HttpClient.HttpClient
    | ManagedPolicy.ManagedPolicy
    | Scope.Scope
  >,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const made = yield* fixture;
      const config = ServerConfig.layerTest(process.cwd(), made.baseDir).pipe(
        Layer.provide(NodeServices.layer),
      );
      const layer = Layer.mergeAll(
        config,
        ServerSecretStore.layer.pipe(
          Layer.provide(Layer.mergeAll(config, NodeServices.layer, SecureRandom.layerWebCrypto)),
        ),
        FetchHttpClient.layer,
        ManagedPolicy.layerTest(),
      );
      return yield* Effect.service(ServerConfig.ServerConfig).pipe(
        Effect.flatMap(({ stateDir }) => test({ ...made, stateDir })),
        Effect.provide(layer),
      );
    }),
  );

const turnOn = (made: Fixture, accessToken = TEST_SIGN_IN_TOKEN) =>
  turnOnLibraosRelay({
    stateDir: made.stateDir,
    consoleUrl: made.relay.url,
    accessToken,
    deviceName: "laptop",
    environmentId: TEST_ENVIRONMENT_ID,
    environmentKey: TEST_ENVIRONMENT_KEY,
  }).pipe(Effect.exit);

describe("remote access through the LibraOS Console's relay", () => {
  it.live(
    "registers with a sign-in, keeps the host token in the secret store, and carries a paired browser",
    () =>
      withFixture((made) =>
        Effect.gen(function* () {
          const { stateDir, relay, local } = made;
          const logged = vi.spyOn(console, "log");
          const warned = vi.spyOn(console, "warn");
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              logged.mockRestore();
              warned.mockRestore();
            }),
          );

          expect(Exit.isSuccess(yield* turnOn(made))).toBe(true);
          const hostKey = yield* Effect.promise(() => loadOrCreateHostKey(stateDir));
          expect(relay.registrations.map((body) => JSON.parse(body))).toEqual([
            {
              device_name: "laptop",
              host_key: toBase64Url(hostKey.publicKey),
              environment_id: TEST_ENVIRONMENT_ID,
              environment_key: TEST_ENVIRONMENT_KEY,
            },
          ]);
          // The token is in the server's secret store and nowhere in relay.json.
          const relayJson = yield* Effect.promise(() =>
            NodeFSP.readFile(NodePath.join(stateDir, "relay", "relay.json"), "utf8"),
          );
          expect(relayJson).not.toContain(TEST_HOST_TOKEN);
          const secret = yield* Effect.flatMap(
            Effect.service(ServerSecretStore.ServerSecretStore),
            (store) => store.get("libraos-relay-host-token"),
          );
          expect(secret._tag === "Some" && new TextDecoder().decode(secret.value)).toBe(
            TEST_HOST_TOKEN,
          );
          expect(yield* Effect.promise(() => readRelayConfig(stateDir))).toEqual({
            relayUrl: relay.url,
            token: TEST_HOST_TOKEN,
            hostId: TEST_HOST_ID,
            source: "libraos",
          });

          // The server's relay host connects with it, as to a Computing Gateway's relay.
          const connected = relay.nextControl();
          made.hosts.push(
            startRelayHost({
              stateDir,
              target: { host: "127.0.0.1", port: local.port },
              backoff: { initialMs: 10, maxMs: 50 },
              pollMs: 50,
              now: () => EPOCH,
            }),
          );
          yield* Effect.promise(() => connected);
          expect((yield* Effect.promise(() => readRelayOverview(stateDir))).relay).toMatchObject({
            relayUrl: relay.url,
            hostId: TEST_HOST_ID,
            libraos: true,
          });

          // A pairing credential says its route is LibraOS's, so Settings links it to the hosted app.
          const issued = yield* withRelayRoute(stateDir)({
            id: "link-1",
            credential: "one-time",
            label: "Browser",
            expiresAt: DateTime.makeUnsafe(EPOCH + 5 * 60 * 1000),
          });
          expect(issued.relay).toMatchObject({ hostId: TEST_HOST_ID, libraos: true });

          // The hosted link: host and label in the query, the token and route only in the fragment.
          const pairing = yield* Effect.promise(() =>
            addRelayToPairingUrl({
              stateDir,
              pairingUrl: `${HOSTED_APP}/pair?host=${encodeURIComponent("http://192.0.2.1:3773")}#token=second`,
              credential: "second",
              expiresAt: EPOCH + 5 * 60 * 1000,
              label: "Browser",
              now: EPOCH,
            }),
          );
          expect(pairing.viaRelay).toBe(true);
          const link = new URL(pairing.pairingUrl);
          expect(link.origin).toBe(HOSTED_APP);
          const route = readRelayRouteFromUrl(pairing.pairingUrl)!;
          for (const secretValue of ["second", route.deviceToken]) {
            expect(`${link.pathname}${link.search}`).not.toContain(secretValue);
          }
          expect(new URLSearchParams(link.hash.slice(1)).get("token")).toBe("second");

          // The browser pairs through the relay with the link's code and reaches the computer.
          const entries = new Map<string, StoredRelayRoute>([
            [
              LABEL,
              {
                route,
                deviceSecretKey: new Uint8Array(NodeCrypto.randomBytes(32)),
                pairingCode: "second",
              },
            ],
          ]);
          const browser = createRelayRouter({
            load: async (label) => entries.get(label) ?? null,
            onPaired: (label) => {
              const stored = entries.get(label)!;
              entries.set(label, { route: stored.route, deviceSecretKey: stored.deviceSecretKey });
            },
            connect: browserDeviceSocketFactory(HeaderlessWebSocket as never),
            randomBytes: (length) => new Uint8Array(NodeCrypto.randomBytes(length)),
          });
          yield* Effect.promise(async () => {
            try {
              const response = await browser.fetch(fetch)(new URL("echo", relayBaseUrl(route)), {
                method: "POST",
                body: "from the hosted app",
              });
              expect(response.status).toBe(201);
              expect(await response.text()).toBe("from the hosted app");
              expect(entries.get(LABEL)?.pairingCode).toBeUndefined();

              const socket = browser.webSocket((): never => {
                throw new Error("not a relay address");
              })(`${relayBaseUrl(route).replace("https", "wss")}ws`, ["rpc"]);
              await new Promise((resolve) => socket.addEventListener("open", resolve));
              const echoed = new Promise<unknown>((resolve) =>
                socket.addEventListener("message", (event) => resolve(event.data)),
              );
              socket.send("ping");
              expect(await echoed).toBe("ping");
              socket.close(1000);
            } finally {
              browser.closeAll();
            }
          });
          expect(local.requests[0]).toEqual({ method: "POST", url: "/echo" });

          // No token in a socket's URL or its selected subprotocol, and none logged.
          for (const upgrade of relay.upgrades) {
            expect(upgrade.selected).toBe(RELAY_SUBPROTOCOL);
            for (const token of [TEST_HOST_TOKEN, route.deviceToken, TEST_SIGN_IN_TOKEN]) {
              expect(upgrade.url).not.toContain(token);
            }
          }
          const output = JSON.stringify([...logged.mock.calls, ...warned.mock.calls]);
          for (const token of [TEST_HOST_TOKEN, route.deviceToken, TEST_SIGN_IN_TOKEN]) {
            expect(output).not.toContain(token);
          }

          // Turning it off removes the relay and its token; paired devices stay for next time.
          const off = yield* makeRelayHostRpc(stateDir).disconnect();
          expect(off.relay).toBeNull();
          expect(off.devices).toHaveLength(1);
          const tokenFile = NodePath.join(stateDir, "secrets", "libraos-relay-host-token.bin");
          yield* Effect.promise(() => expect(NodeFSP.stat(tokenFile)).rejects.toThrow());
        }),
      ),
  );

  it.live(
    "lets the account's phone in without a code, or after approval here, and signs it in inside the session",
    () =>
      withFixture((made) =>
        Effect.gen(function* () {
          const { stateDir, relay, local } = made;
          expect(Exit.isSuccess(yield* turnOn(made))).toBe(true);
          const hostKey = yield* Effect.promise(() => loadOrCreateHostKey(stateDir));
          const LAN = "http://192.168.1.20:3773";
          const connected = relay.nextControl();
          made.hosts.push(
            startRelayHost({
              stateDir,
              target: { host: "127.0.0.1", port: local.port },
              backoff: { initialMs: 10, maxMs: 50 },
              pollMs: 50,
              now: () => EPOCH,
              issueAccountSession: async () => ({
                credential: "pairing-credential-1",
                expiresAt: "2026-01-01T00:05:00.000Z",
                directEndpoints: [{ kind: "lan", httpBaseUrl: LAN }],
              }),
            }),
          );
          yield* Effect.promise(() => connected);

          const askForSession = async (mux: Multiplexer) => {
            const stream = mux.openHttp({
              method: "POST",
              path: RELAY_ACCOUNT_SESSION_PATH,
              headers: {},
            });
            stream.end();
            const chunks: Array<Uint8Array> = [];
            let status = 0;
            await new Promise<void>((resolve) => {
              stream.onEvent = (event) => {
                if (event.type === "head") status = event.head.status;
                if (event.type === "data") {
                  chunks.push(event.data);
                  stream.release(event.credit);
                }
                if (event.type === "end" || event.type === "reset") resolve();
              };
            });
            return { status, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown };
          };

          // The Console's relay vouches for the phone: no code, and its key is kept as an account's.
          const phone = relay.mintAccountDevice("Jo's phone");
          const phoneKeys = generateKeyPair();
          const session = yield* Effect.promise(() =>
            connectDevice({
              relayUrl: relay.url,
              deviceToken: phone.deviceToken,
              deviceKeys: phoneKeys,
              hostKey: hostKey.publicKey,
            }),
          );
          expect(yield* Effect.promise(() => askForSession(session.mux))).toEqual({
            status: 200,
            body: {
              credential: "pairing-credential-1",
              expiresAt: "2026-01-01T00:05:00.000Z",
              directEndpoints: [{ kind: "lan", httpBaseUrl: LAN }],
            },
          });
          // The phone trades the credential (directly, on the LAN) for its session here.
          expect(
            yield* Effect.promise(() =>
              linkRelaySession(stateDir, "pairing-credential-1", "session-jo"),
            ),
          ).toBe(true);
          // The sign-in is the host's own answer: the server behind it never sees the request, and
          // the relay never sees this computer's address.
          expect(local.requests).toEqual([]);
          expect(
            JSON.stringify([relay.registrations, relay.requests, relay.upgrades]),
          ).not.toContain("192.168.1.20");
          session.session.close();
          expect((yield* Effect.promise(() => readRelayOverview(stateDir))).devices).toMatchObject([
            { deviceId: phone.deviceId, label: "Jo's phone", kind: "account" },
          ]);

          // With approval required, a new phone waits, and gets in once approved here.
          yield* Effect.promise(() => writeRelayPreferences(stateDir, { requireApproval: true }));
          const second = relay.mintAccountDevice("Sam's phone");
          const secondKeys = generateKeyPair();
          const waiting = yield* Effect.promise(() =>
            connectDevice({
              relayUrl: relay.url,
              deviceToken: second.deviceToken,
              deviceKeys: secondKeys,
              hostKey: hostKey.publicKey,
            }),
          );
          expect(yield* Effect.promise(() => waiting.closed)).toBe(
            SessionCloseCode.PENDING_APPROVAL,
          );
          const overview = yield* Effect.promise(() => readRelayOverview(stateDir));
          expect(overview.requireApproval).toBe(true);
          expect(overview.pending).toMatchObject([
            { deviceId: second.deviceId, label: "Sam's phone" },
          ]);
          expect(overview.devices).toHaveLength(1);
          expect(
            yield* Effect.promise(() =>
              approveRelayDevice(stateDir, second.deviceId, "2026-01-01T00:00:00.000Z"),
            ),
          ).toBe(true);
          const approved = yield* Effect.promise(() =>
            connectDevice({
              relayUrl: relay.url,
              deviceToken: second.deviceToken,
              deviceKeys: secondKeys,
              hostKey: hostKey.publicKey,
            }),
          );
          yield* Effect.promise(() => approved.mux.ping());
          // The first phone, already let in, is not asked again.
          const back = yield* Effect.promise(() =>
            connectDevice({
              relayUrl: relay.url,
              deviceToken: phone.deviceToken,
              deviceKeys: phoneKeys,
              hostKey: hostKey.publicKey,
            }),
          );
          yield* Effect.promise(() => back.mux.ping());

          // Signing out of LibraOS removes the relay and the account's phones, and ends their
          // sessions here, however the phone reaches this computer; one made meanwhile too.
          const ended: Array<string> = [];
          yield* forgetLibraosRelay(stateDir, (sessionId) =>
            Effect.promise(async () => {
              if (ended.push(sessionId) > 1) return;
              await linkAccountCredential(stateDir, phone.deviceId, "pairing-credential-2");
              await linkRelaySession(stateDir, "pairing-credential-2", "session-jo-2");
            }),
          );
          expect(ended).toEqual(["session-jo", "session-jo-2"]);
          expect(yield* Effect.promise(() => readRelayConfig(stateDir))).toBeNull();
          const after = yield* Effect.promise(() => readRelayOverview(stateDir));
          expect(after.devices).toEqual([]);
          expect(after.pending).toEqual([]);
          expect(yield* Effect.promise(() => back.closed)).toBeGreaterThan(0);
        }),
      ),
  );

  it.live("turning on again keeps the new host the Console answers, and leaves one", () =>
    withFixture((made) =>
      Effect.gen(function* () {
        expect(Exit.isSuccess(yield* turnOn(made))).toBe(true);
        expect(Exit.isSuccess(yield* turnOn(made))).toBe(true);
        // The Console gives the same computer a new host id; its environment id stays.
        const config = yield* Effect.promise(() => readRelayConfig(made.stateDir));
        expect(config?.hostId).not.toBe(TEST_HOST_ID);
        expect(made.relay.activeHosts()).toEqual([
          expect.objectContaining({ id: config?.hostId, environmentId: TEST_ENVIRONMENT_ID }),
        ]);
      }),
    ),
  );

  it.live("keeps nothing when the plan has no remote access, and says so", () =>
    withFixture((made) =>
      Effect.gen(function* () {
        made.relay.setNotAllowed(true);
        const exit = yield* turnOn(made);
        expect(Exit.isFailure(exit)).toBe(true);
        expect(JSON.stringify(exit)).toContain('"notAllowed":true');
        expect(JSON.stringify(exit)).toContain("Plans");
        expect(yield* Effect.promise(() => readRelayConfig(made.stateDir))).toBeNull();
        expect(made.relay.registrations).toEqual([]);
      }),
    ),
  );

  it.live("refuses a sign-in the Console does not accept", () =>
    withFixture((made) =>
      Effect.gen(function* () {
        expect(Exit.isFailure(yield* turnOn(made, "expired"))).toBe(true);
        expect(yield* Effect.promise(() => readRelayConfig(made.stateDir))).toBeNull();
      }),
    ),
  );

  it.live("does not replace a Computing Gateway relay this computer already uses", () =>
    withFixture((made) =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          writeRelayConfig(made.stateDir, {
            relayUrl: "https://gateway.example",
            token: "gateway-token",
            hostId: "h",
          }),
        );
        expect(Exit.isFailure(yield* turnOn(made))).toBe(true);
        expect(made.relay.registrations).toEqual([]);
        const kept = yield* Effect.promise(() => readRelayConfig(made.stateDir));
        expect(kept?.relayUrl).toBe("https://gateway.example");
      }),
    ),
  );

  it.live("refuses to register while the managed policy keeps remote clients out", () =>
    withFixture((made) =>
      Effect.gen(function* () {
        const exit = yield* turnOn(made).pipe(
          Effect.provide(ManagedPolicy.layerTest(REMOTE_CLIENTS_OFF)),
        );
        expect(Exit.isFailure(exit)).toBe(true);
        expect(JSON.stringify(exit)).toContain(
          "Example Corp's policy does not allow remote clients, so this computer cannot turn on remote access through LibraOS.",
        );
        // Nothing reached the relay, and nothing is kept.
        expect(made.relay.requests).toEqual([]);
        expect(made.relay.upgrades).toEqual([]);
        expect(yield* Effect.promise(() => readRelayConfig(made.stateDir))).toBeNull();
      }),
    ),
  );

  it.live(
    "a host registered before the policy turned off closes its control socket and does not connect again",
    () =>
      withFixture((made) =>
        Effect.gen(function* () {
          expect(Exit.isSuccess(yield* turnOn(made))).toBe(true);
          const server = HttpServer.HttpServer.of({
            address: NetAddress.inetAddressFromIpStringUnsafe("127.0.0.1", made.local.port),
            serve: (() => Effect.void) as HttpServer.HttpServer["Service"]["serve"],
          });
          const serve = (policy?: ManagedPolicyDocument) =>
            Layer.build(
              RelayHostLayer.layerWithPolicy.pipe(
                Layer.provide(ManagedPolicy.layerTest(policy)),
                Layer.provide(Layer.succeed(HttpServer.HttpServer, server)),
              ),
            );

          // The server runs with remote clients allowed, so the relay host connects.
          const running = yield* Scope.make();
          const connected = made.relay.nextControl();
          yield* serve().pipe(Scope.provide(running));
          const control = yield* Effect.promise(() => connected);
          const closed = new Promise<void>((resolve) => control.once("close", () => resolve()));

          // The policy applies when the server starts again: the old server closes its socket...
          yield* Scope.close(running, Exit.void);
          yield* Effect.promise(() => closed);
          const upgrades = made.relay.upgrades.length;

          // ...and the new one, under a policy without remote clients, never opens one. A host
          // that runs connects within milliseconds, so a second without one is enough.
          const reconnected = made.relay.nextControl();
          yield* serve(REMOTE_CLIENTS_OFF);
          const again = yield* Effect.promise(() => reconnected).pipe(
            Effect.timeoutOption("1 second"),
          );
          expect(again._tag).toBe("None");
          expect(made.relay.upgrades).toHaveLength(upgrades);
          // The registration stays, so allowing remote clients again needs no new sign-in.
          expect(yield* Effect.promise(() => readRelayConfig(made.stateDir))).toMatchObject({
            source: "libraos",
            hostId: TEST_HOST_ID,
          });
        }),
      ),
  );
});

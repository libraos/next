// oxlint-disable effecttsgo/node-builtin-import -- a workspace's server behind the in-repo test relay, which stands in for the Console, on real sockets.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import type { Multiplexer } from "@t3tools/relay-session/mux";
import { generateKeyPair } from "@t3tools/relay-session/noise";
import { SessionCloseCode } from "@t3tools/relay-session/session";
import { readRelayRouteFromUrl, relayBaseUrl } from "@t3tools/relay-session/route";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { describe, expect, vi } from "vite-plus/test";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import {
  readWorkspaceHost,
  registerWorkspaceHost,
  revokeAttempt,
  writeWorkspaceHost,
} from "../workspaceRelay.ts";
import { forgetLibraosRelay } from "./libraosRelay.ts";
import { startRelayHost } from "./relayHost.ts";
import { readRelayConfig } from "./relayStore.ts";
import {
  connectDevice,
  listen,
  startTestRelay,
  TEST_HOST_ID,
  TEST_HOST_TOKEN,
  TEST_REFRESH_TOKEN,
  TEST_SIGN_IN_TOKEN,
} from "./testRelay.ts";
import { adoptWorkspaceHost, workspaceHostIdentity, workspacePairingUrl } from "./workspaceHost.ts";

const EPOCH = Date.UTC(2026, 0, 1);
const ENVIRONMENT_KEY = NodeCrypto.generateKeyPairSync("ed25519")
  .publicKey.export({ type: "spki", format: "pem" })
  .toString();

/** The server inside the workspace: it answers every request with its own name. */
const startWorkspaceServer = async () => {
  const server = NodeHttp.createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/plain" });
    response.end("workspace dev");
  });
  const port = await listen(server);
  return { port, close: () => new Promise((resolve) => server.close(resolve)) };
};

const ask = async (mux: Multiplexer) => {
  const stream = mux.openHttp({ method: "GET", path: "/", headers: {} });
  stream.end();
  const chunks: Array<Uint8Array> = [];
  await new Promise<void>((resolve) => {
    stream.onEvent = (event) => {
      if (event.type === "data") {
        chunks.push(event.data);
        stream.release(event.credit);
      }
      if (event.type === "end" || event.type === "reset") resolve();
    };
  });
  return Buffer.concat(chunks).toString("utf8");
};

describe("a cloud workspace as its own relay host", () => {
  it.live(
    "registers with the workspace's keys, admits the owner's devices, refuses others, stays reachable with no forward, and is revoked on disconnect",
    () =>
      Effect.gen(function* () {
        // Two separate homes: this computer's and the workspace's. Nothing is shared but stdin.
        const workspaceDir = yield* Effect.acquireRelease(
          Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "workspace-host-"))),
          (dir) => Effect.promise(() => NodeFSP.rm(dir, { recursive: true, force: true })),
        );
        const relay = yield* Effect.acquireRelease(
          Effect.promise(() => startTestRelay()),
          (made) => Effect.promise(() => made.close()),
        );
        const server = yield* Effect.acquireRelease(
          Effect.promise(() => startWorkspaceServer()),
          (made) => Effect.promise(() => made.close()),
        );
        const config = ServerConfig.layerTest(process.cwd(), workspaceDir).pipe(
          Layer.provide(NodeServices.layer),
        );
        const inside = Layer.mergeAll(
          config,
          ServerSecretStore.layer.pipe(
            Layer.provide(Layer.mergeAll(config, NodeServices.layer, SecureRandom.layerWebCrypto)),
          ),
          ManagedPolicy.layerTest(),
        );
        const { stateDir } = yield* Effect.service(ServerConfig.ServerConfig).pipe(
          Effect.provide(config),
        );
        const logged = vi.spyOn(console, "log");
        const warned = vi.spyOn(console, "warn");
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            logged.mockRestore();
            warned.mockRestore();
          }),
        );

        // Inside: public keys only.
        const identity = yield* workspaceHostIdentity({
          stateDir,
          environmentId: "env-ws",
          environmentKey: ENVIRONMENT_KEY,
        });
        expect(identity.relay).toBe(false);

        // This computer: the workspace's own sign-in registers it with the workspace's keys.
        const outsideSecrets = new Map<string, Uint8Array>();
        const outside = Layer.mergeAll(
          FetchHttpClient.layer,
          Layer.succeed(
            ServerSecretStore.ServerSecretStore,
            ServerSecretStore.ServerSecretStore.of({
              get: (name) => Effect.sync(() => Option.fromUndefinedOr(outsideSecrets.get(name))),
              set: (name, value) => Effect.sync(() => void outsideSecrets.set(name, value)),
              remove: (name) => Effect.sync(() => void outsideSecrets.delete(name)),
              create: (name, value) => Effect.sync(() => void outsideSecrets.set(name, value)),
              getOrCreateRandom: () => Effect.die("unused"),
            }),
          ),
        );
        const registered = yield* registerWorkspaceHost({
          consoleUrl: relay.url,
          accessToken: TEST_SIGN_IN_TOKEN,
          refreshToken: TEST_REFRESH_TOKEN,
          name: "dev",
          identity,
        }).pipe(Effect.provide(outside));
        if (registered.kind !== "registered") throw new Error(registered.kind);
        const host = { hostId: registered.hostId, hostToken: registered.hostToken };
        expect(JSON.parse(relay.registrations[0]!)).toEqual({
          device_name: "Workspace dev",
          host_key: identity.hostKey,
          environment_id: "env-ws",
          environment_key: ENVIRONMENT_KEY,
        });
        yield* writeWorkspaceHost("dev", {
          consoleUrl: relay.url,
          hostId: host.hostId,
          environmentId: "env-ws",
          refreshToken: TEST_REFRESH_TOKEN,
          accessToken: TEST_SIGN_IN_TOKEN,
          accessExpiresAt: Number.MAX_SAFE_INTEGER,
          revoke: "none",
        }).pipe(Effect.provide(outside));

        // Inside again: the grant arrives as stdin text and is kept as a signed-in computer keeps it.
        const grant = JSON.stringify({ consoleUrl: relay.url, ...host });
        expect(yield* adoptWorkspaceHost({ stateDir, grant }).pipe(Effect.provide(inside))).toEqual(
          { hostId: TEST_HOST_ID },
        );
        expect(yield* Effect.promise(() => readRelayConfig(stateDir))).toMatchObject({
          source: "libraos",
          hostId: TEST_HOST_ID,
        });
        const relayJson = yield* Effect.promise(() =>
          NodeFSP.readFile(NodePath.join(stateDir, "relay", "relay.json"), "utf8"),
        );
        expect(relayJson).not.toContain(TEST_HOST_TOKEN);
        expect(
          (yield* workspaceHostIdentity({ stateDir, environmentId: "env-ws", environmentKey: "" }))
            .relay,
        ).toBe(true);
        // A grant that isn't one is refused, and says nothing of what it held.
        const bad = yield* adoptWorkspaceHost({
          stateDir,
          grant: `{"hostToken":"${TEST_HOST_TOKEN}"`,
        }).pipe(Effect.provide(inside), Effect.exit);
        expect(Exit.isFailure(bad)).toBe(true);
        expect(JSON.stringify(bad)).not.toContain(TEST_HOST_TOKEN);

        // The workspace's server runs its relay host. This computer holds no forward at all.
        const connected = relay.nextControl();
        const relayHost = startRelayHost({
          stateDir,
          target: { host: "127.0.0.1", port: server.port },
          backoff: { initialMs: 10, maxMs: 50 },
          pollMs: 50,
          now: () => EPOCH,
          issueAccountSession: async () => ({
            credential: "pairing-credential",
            expiresAt: "2026-01-01T00:05:00.000Z",
            directEndpoints: [],
          }),
        });
        yield* Effect.addFinalizer(() => Effect.promise(() => relayHost.stop()));
        yield* Effect.promise(() => connected);
        const hostKey = new Uint8Array(Buffer.from(identity.hostKey, "base64url"));

        // The owner's phone, which the Console vouches for, gets in with no step at the workspace.
        const phone = relay.mintAccountDevice("Jo's phone");
        const phoneKeys = generateKeyPair();
        const session = yield* Effect.promise(() =>
          connectDevice({
            relayUrl: relay.url,
            deviceToken: phone.deviceToken,
            deviceKeys: phoneKeys,
            hostKey,
          }),
        );
        expect(yield* Effect.promise(() => ask(session.mux))).toBe("workspace dev");

        // A device the Console does not vouch for, without a pairing code, is refused.
        const stranger = relay.mintDevice();
        const refused = yield* Effect.promise(() =>
          connectDevice({
            relayUrl: relay.url,
            deviceToken: stranger.deviceToken,
            deviceKeys: generateKeyPair(),
            hostKey,
          }),
        );
        expect(yield* Effect.promise(() => refused.closed)).toBe(SessionCloseCode.NOT_AUTHORIZED);

        // The desktop app pairs through the relay address alone.
        const pairing = yield* workspacePairingUrl({
          stateDir,
          credential: "one-time-code",
          expiresAt: EPOCH + 5 * 60 * 1000,
          now: EPOCH,
          pairingLinkId: "link-1",
        });
        const route = readRelayRouteFromUrl(pairing.pairingUrl!)!;
        expect(new URL(pairing.pairingUrl!).origin).toBe(new URL(relayBaseUrl(route)).origin);
        expect(new URLSearchParams(new URL(pairing.pairingUrl!).hash.slice(1)).get("token")).toBe(
          "one-time-code",
        );
        const paired = yield* Effect.promise(() =>
          connectDevice({
            relayUrl: relay.url,
            deviceToken: route.deviceToken,
            deviceKeys: generateKeyPair(),
            hostKey,
            pairingCode: "one-time-code",
          }),
        );
        expect(yield* Effect.promise(() => ask(paired.mux))).toBe("workspace dev");

        // Disconnect: this computer signs the workspace out, the Console revokes the host and
        // closes its connections, and the workspace forgets its registration.
        const kept = yield* readWorkspaceHost("dev").pipe(Effect.provide(outside));
        const revoked = yield* revokeAttempt("dev", kept!).pipe(Effect.provide(outside));
        expect(revoked).toEqual({ kind: "revoked" });
        expect(relay.hostRevoked()).toBe(true);
        expect(yield* Effect.promise(() => session.closed)).toBeGreaterThan(0);
        const after = yield* Effect.promise(() =>
          connectDevice({
            relayUrl: relay.url,
            deviceToken: phone.deviceToken,
            deviceKeys: phoneKeys,
            hostKey,
          }).then(
            () => 0,
            () => -1,
          ),
        );
        expect(after).toBe(-1);
        yield* forgetLibraosRelay(stateDir).pipe(Effect.provide(inside));
        expect(yield* Effect.promise(() => readRelayConfig(stateDir))).toBeNull();

        // No token was ever logged, in either home.
        const output = JSON.stringify([...logged.mock.calls, ...warned.mock.calls]);
        for (const token of [
          TEST_HOST_TOKEN,
          TEST_SIGN_IN_TOKEN,
          TEST_REFRESH_TOKEN,
          route.deviceToken,
        ])
          expect(output).not.toContain(token);
      }).pipe(Effect.scoped),
  );
});

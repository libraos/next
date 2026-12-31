// oxlint-disable effecttsgo/node-builtin-import -- the test relay stands in for the Console on a real socket.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import type { ManagedPolicyDocument } from "@t3tools/contracts/managedPolicy";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { describe, expect } from "vite-plus/test";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { PUBLISH_AGENT_ACTIVITY_SECRET } from "../../cloud/config.ts";
import * as ServerConfig from "../../config.ts";
import type { DeviceCode } from "../../gateway/deviceSignIn.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import { remoteControlOff, remoteControlOn, remoteControlStatus } from "./remoteControl.ts";
import { formatSignInCode, formatStatus } from "./remoteControlCli.ts";
import { writeRelayConfig } from "./relayStore.ts";
import { startTestRelay, TEST_ACCOUNT_EMAIL, TEST_USER_CODE } from "./testRelay.ts";

const REMOTE_CLIENTS_OFF: ManagedPolicyDocument = {
  schemaVersion: 1,
  organization: "Example Corp",
  limits: { clients: ["desktop", "local-browser"] },
};

const withComputer = <A, E>(
  test: (made: {
    readonly stateDir: string;
    readonly relay: Awaited<ReturnType<typeof startTestRelay>>;
    readonly codes: Array<DeviceCode>;
    readonly on: () => ReturnType<typeof remoteControlOn>;
  }) => Effect.Effect<
    A,
    E,
    | ServerSecretStore.ServerSecretStore
    | ServerConfig.ServerConfig
    | ManagedPolicy.ManagedPolicy
    | HttpClient.HttpClient
  >,
  policy?: ManagedPolicyDocument,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const made = yield* Effect.acquireRelease(
        Effect.promise(async () => ({
          baseDir: await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "remote-control-")),
          relay: await startTestRelay(),
        })),
        ({ baseDir, relay }) =>
          Effect.promise(async () => {
            await relay.close();
            await NodeFSP.rm(baseDir, { recursive: true, force: true });
          }),
      );
      const config = ServerConfig.layerTest(process.cwd(), made.baseDir).pipe(
        Layer.provide(NodeServices.layer),
      );
      const layer = Layer.mergeAll(
        config,
        ServerSecretStore.layer.pipe(
          Layer.provide(Layer.mergeAll(config, NodeServices.layer, SecureRandom.layerWebCrypto)),
        ),
        FetchHttpClient.layer,
        ManagedPolicy.layerTest(policy),
      );
      const codes: Array<DeviceCode> = [];
      return yield* Effect.service(ServerConfig.ServerConfig).pipe(
        Effect.flatMap(({ stateDir }) =>
          test({
            stateDir,
            relay: made.relay,
            codes,
            on: () =>
              remoteControlOn({
                stateDir,
                consoleUrl: made.relay.url,
                deviceName: "laptop",
                environmentId: "env-laptop",
                environmentKey: "test-environment-key",
                showCode: (code) => Effect.sync(() => void codes.push(code)),
              }),
          }),
        ),
        Effect.provide(layer),
      );
    }),
  );

const publishing = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const value = yield* secrets.get(PUBLISH_AGENT_ACTIVITY_SECRET);
  return Option.map(value, (bytes) => new TextDecoder().decode(bytes));
});

describe("libraos remote-control", () => {
  it.live("signs in with a code, then turns off and on as the Phone switch does", () =>
    withComputer(({ stateDir, relay, codes, on }) =>
      Effect.gen(function* () {
        expect(yield* on()).toEqual({ kind: "signedIn", email: TEST_ACCOUNT_EMAIL });
        expect(codes.map((code) => code.userCode)).toEqual([TEST_USER_CODE]);
        expect(formatSignInCode(codes[0]!)).toContain(TEST_USER_CODE);
        expect(relay.registrations).toHaveLength(1);
        const after = yield* remoteControlStatus(stateDir);
        expect(after.status.relay).toMatchObject({ libraos: true, off: false });
        expect(formatStatus(after)).toContain("Remote access: on (through LibraOS)");
        expect(formatStatus(after)).not.toContain("not signed in");

        expect(yield* remoteControlOff(stateDir)).toEqual({ kind: "turnedOff" });
        expect((yield* remoteControlStatus(stateDir)).status.relay?.off).toBe(true);
        expect(yield* publishing).toEqual(Option.some("false"));
        expect(yield* remoteControlOff(stateDir)).toEqual({ kind: "alreadyOff" });

        // The registration stays: on again needs no sign-in and no second registration.
        expect(yield* on()).toEqual({ kind: "turnedOn" });
        expect(codes).toHaveLength(1);
        expect(relay.registrations).toHaveLength(1);
        expect(yield* publishing).toEqual(Option.some("true"));
        expect(yield* on()).toEqual({ kind: "alreadyOn" });
      }),
    ),
  );

  it.live("leaves a relay set up with `libraos relay connect` alone", () =>
    withComputer(({ stateDir, relay, codes, on }) =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          writeRelayConfig(stateDir, {
            relayUrl: "https://relay.example.test",
            token: "own-token",
            hostId: "own-host",
          }),
        );
        const other = { kind: "otherRelay", relayUrl: "https://relay.example.test" };
        expect(yield* on()).toEqual(other);
        expect(yield* remoteControlOff(stateDir)).toEqual(other);
        expect(codes).toHaveLength(0);
        expect(relay.requests).toEqual([]);
      }),
    ),
  );

  it.live("shows no sign-in code while the managed policy keeps remote clients out", () =>
    withComputer(
      ({ relay, codes, on }) =>
        Effect.gen(function* () {
          const exit = yield* Effect.exit(on());
          expect(Exit.isFailure(exit)).toBe(true);
          expect(codes).toHaveLength(0);
          expect(relay.requests).toEqual([]);
        }),
      REMOTE_CLIENTS_OFF,
    ),
  );
});

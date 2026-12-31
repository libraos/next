// oxlint-disable effecttsgo/node-builtin-import -- checks the files and modes `relay connect` writes.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NetService from "@t3tools/shared/Net";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as TestConsole from "effect/testing/TestConsole";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { runCliWith } from "../../binCli.ts";
import { addRelayDevice, listRelayDevices, readRelayConfig } from "./relayStore.ts";
import { startTestRelay, TEST_HOST_ID, TEST_HOST_TOKEN } from "./testRelay.ts";

const windowsHost = HostProcess.Platform.defaultValue() === "win32";

const runCli = (args: ReadonlyArray<string>) =>
  runCliWith(args, { version: "0.0.0" }).pipe(
    Effect.provide(
      Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        NetService.layer,
        FetchHttpClient.layer,
        TestConsole.layer,
      ),
    ),
  );

const withRelayAndBaseDir = <A, E, R>(
  use: (input: {
    readonly relay: Awaited<ReturnType<typeof startTestRelay>>;
    readonly relayUrl: string;
    readonly baseDir: string;
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.acquireUseRelease(
    Effect.promise(async () => ({
      relay: await startTestRelay(),
      baseDir: await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "relay-cli-")),
    })),
    ({ relay, baseDir }) => use({ relay, relayUrl: relay.url, baseDir }),
    ({ relay, baseDir }) =>
      Effect.promise(async () => {
        await relay.close();
        await NodeFSP.rm(baseDir, { recursive: true, force: true });
      }),
  );

describe("libraos relay", () => {
  it.effect("connect checks the token with the relay and stores it for this user only", () =>
    withRelayAndBaseDir(({ relayUrl, baseDir }) =>
      Effect.gen(function* () {
        yield* runCli([
          "relay",
          "connect",
          relayUrl,
          "--token",
          TEST_HOST_TOKEN,
          "--base-dir",
          baseDir,
        ]);
        const stateDir = NodePath.join(baseDir, "userdata");
        const config = yield* Effect.promise(() => readRelayConfig(stateDir));
        assert.deepStrictEqual(config, {
          relayUrl,
          token: TEST_HOST_TOKEN,
          hostId: TEST_HOST_ID,
        });
        if (!windowsHost) {
          for (const file of ["relay.json", "host-key"]) {
            const stat = yield* Effect.promise(() =>
              NodeFSP.stat(NodePath.join(stateDir, "relay", file)),
            );
            assert.strictEqual(stat.mode & 0o777, 0o600, file);
          }
        }

        yield* runCli(["relay", "disconnect", "--base-dir", baseDir]);
        assert.strictEqual(yield* Effect.promise(() => readRelayConfig(stateDir)), null);
      }),
    ),
  );

  it.effect("revoke deletes the device's key here and revokes it at the relay", () =>
    withRelayAndBaseDir(({ relay, relayUrl, baseDir }) =>
      Effect.gen(function* () {
        yield* runCli([
          "relay",
          "connect",
          relayUrl,
          "--token",
          TEST_HOST_TOKEN,
          "--base-dir",
          baseDir,
        ]);
        const stateDir = NodePath.join(baseDir, "userdata");
        const { deviceId } = relay.mintDevice();
        yield* Effect.promise(() =>
          addRelayDevice(stateDir, {
            deviceId,
            publicKey: "key",
            label: "phone",
            addedAt: "2026-01-01T00:00:00.000Z",
          }),
        );
        yield* runCli(["relay", "revoke", deviceId, "--base-dir", baseDir]);
        assert.deepStrictEqual(yield* Effect.promise(() => listRelayDevices(stateDir)), []);
        assert.deepStrictEqual(relay.revoked, [deviceId]);
      }),
    ),
  );

  it.effect("connect stores nothing when the relay refuses the token", () =>
    withRelayAndBaseDir(({ relayUrl, baseDir }) =>
      Effect.gen(function* () {
        const exit = yield* runCli([
          "relay",
          "connect",
          relayUrl,
          "--token",
          "wrong",
          "--base-dir",
          baseDir,
        ]).pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(exit));
        assert.strictEqual(
          yield* Effect.promise(() => readRelayConfig(NodePath.join(baseDir, "userdata"))),
          null,
        );
      }),
    ),
  );

  it.effect("connect refuses a plain-HTTP relay on another machine", () =>
    Effect.gen(function* () {
      const exit = yield* runCli([
        "relay",
        "connect",
        "http://relay.example.com",
        "--token",
        "t",
      ]).pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(exit));
    }),
  );
});

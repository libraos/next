import {
  SourceControlProviderKind,
  type VcsError,
  VcsProcessExitError,
  VcsProcessSpawnError,
  VcsProcessTimeoutError,
} from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import {
  providerAuth,
  type SourceControlProviderDiscoverySpec,
} from "@t3tools/source-control-core/server/discovery";
import type * as SourceControlHost from "@t3tools/source-control-core/server/SourceControlHost";
import {
  fakeDiscovery,
  fakeSourceControlProvider,
} from "@t3tools/source-control-testing/fakeSourceControlDriver";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { SpawnExecutableResolution, WindowsShellEnvironment } from "@t3tools/shared/shell";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as SourceControlDiscovery from "./SourceControlDiscovery.ts";
import * as SourceControlProviderRegistry from "./SourceControlProviderRegistry.ts";

const kind = SourceControlProviderKind.make;

// Serves both the host's runs and the server's own VCS probes, whose inputs share these fields.
const run = (
  input: Pick<
    SourceControlHost.SourceControlProcessInput,
    "operation" | "command" | "args" | "cwd"
  >,
): Effect.Effect<SourceControlHost.SourceControlProcessOutput, VcsError> => {
  const context = { operation: input.operation, command: input.command, cwd: input.cwd };
  if (input.command === "slow-cli") {
    return Effect.fail(new VcsProcessTimeoutError({ ...context, timeoutMs: 5_000 }));
  }
  if (input.command === "broken-cli") {
    return Effect.fail(
      new VcsProcessExitError({ ...context, exitCode: 1, detail: "broken-cli: bad install" }),
    );
  }
  if (input.command === "absent-cli") {
    return Effect.fail(
      new VcsProcessSpawnError({
        ...context,
        cause: PlatformError.systemError({
          _tag: "NotFound",
          module: "ChildProcess",
          method: "spawn",
          pathOrDescriptor: input.command,
        }),
      }),
    );
  }
  if (input.args[0] === "--version") {
    return input.command === "missing-cli"
      ? Effect.fail(
          new VcsProcessSpawnError({
            operation: input.operation,
            command: input.command,
            cwd: input.cwd,
            cause: new Error(`${input.command} not found`),
          }),
        )
      : Effect.succeed(TestSourceControlHost.processOutput(`${input.command} version test\n`));
  }
  return Effect.succeed(
    TestSourceControlHost.processOutput(`signed in as ${input.command}-user\n`),
  );
};

const cliDiscovery = (
  name: string,
  executable = name === "beta" ? "missing-cli" : `${name}-cli`,
) => ({
  type: "cli" as const,
  kind: kind(name),
  label: name,
  installHint: `Install ${name}.`,
  executable,
  versionArgs: ["--version"],
  authArgs: ["auth", "status"],
  parseAuth: ({ stdout }: { readonly stdout: string }) =>
    providerAuth({ status: "authenticated", account: /as (\S+)/.exec(stdout)?.[1] }),
});

const defaultDiscoveries = [
  cliDiscovery("alpha"),
  cliDiscovery("beta"),
  fakeDiscovery("gamma", {
    probeAuth: Effect.succeed(providerAuth({ status: "authenticated", account: "api-user" })),
  }),
];

const onPath = (command: string) => `/usr/local/bin/${command}`;

const layerDiscovery = (
  runProcess = run,
  discoveries: ReadonlyArray<SourceControlProviderDiscoverySpec> = defaultDiscoveries,
) =>
  Layer.effect(
    SourceControlProviderRegistry.SourceControlProviderRegistry,
    SourceControlProviderRegistry.makeWithProviders(
      discoveries.map((discovery) => ({
        kind: discovery.kind,
        provider: fakeSourceControlProvider(discovery.kind),
        discovery,
      })),
    ),
  ).pipe(
    Layer.provideMerge(TestSourceControlHost.layer({ process: { run: runProcess } })),
    Layer.provideMerge(ServerSettings.ServerSettingsService.layerTest()),
    Layer.provideMerge(Layer.mock(VcsDriverRegistry.VcsDriverRegistry)({})),
    Layer.provideMerge(Layer.mock(VcsProcess.VcsProcess)({ run: runProcess })),
    Layer.provideMerge(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-source-control-discovery-" }),
    ),
    Layer.provideMerge(NodeServices.layer),
  );

it.effect("reports every hosting integration in registry order with its sign-in", () =>
  Effect.gen(function* () {
    const discovery = yield* SourceControlDiscovery.SourceControlDiscovery;
    const result = yield* discovery.discover;

    assert.deepStrictEqual(
      result.sourceControlProviders.map((item) => ({
        kind: item.kind,
        status: item.status,
        version: item.version,
        auth: item.auth.status,
        account: item.auth.account,
      })),
      [
        {
          kind: kind("alpha"),
          status: "available",
          version: Option.some("alpha-cli version test"),
          auth: "authenticated",
          account: Option.some("alpha-cli-user"),
        },
        {
          kind: kind("beta"),
          status: "missing",
          version: Option.none(),
          auth: "unknown",
          account: Option.none(),
        },
        {
          kind: kind("gamma"),
          status: "available",
          version: Option.none(),
          auth: "authenticated",
          account: Option.some("api-user"),
        },
      ],
    );
    assert.deepStrictEqual(
      result.versionControlSystems.map((item) => [item.kind, item.status]),
      [
        ["git", "available"],
        ["jj", "available"],
      ],
    );
  }).pipe(
    Effect.provide(SourceControlDiscovery.layer.pipe(Layer.provide(layerDiscovery()))),
    Effect.provideService(SpawnExecutableResolution, onPath),
  ),
);

it.effect.each(["linux", "win32"] as const)(
  "advises installing jj without Homebrew on %s",
  (platform) =>
    Effect.gen(function* () {
      const discovery = yield* SourceControlDiscovery.SourceControlDiscovery;
      const jj = (yield* discovery.discover).versionControlSystems.find(
        (item) => item.kind === "jj",
      );
      assert.strictEqual(jj?.status, "missing");
      assert.include(jj?.installHint, "https://jj-vcs.github.io/jj/latest/install-and-setup/");
      assert.notInclude(jj?.installHint, "brew");
    }).pipe(
      Effect.provide(
        SourceControlDiscovery.layer.pipe(
          Layer.provide(
            layerDiscovery((input) =>
              run(input.command === "jj" ? { ...input, command: "absent-cli" } : input),
            ),
          ),
        ),
      ),
      Effect.provideService(HostProcess.Platform, platform),
      Effect.provideService(WindowsShellEnvironment, () => Effect.succeed({})),
    ),
);

it.effect("probes with the registry PATH an installer wrote after launch on Windows", () => {
  const installed = "C:\\Program Files\\GitHub CLI";
  const env: NodeJS.ProcessEnv = { Path: "C:\\Windows" };
  const probedPaths: Array<string | undefined> = [];
  return Effect.gen(function* () {
    const discovery = yield* SourceControlDiscovery.SourceControlDiscovery;
    yield* discovery.discover;
    assert.deepStrictEqual(probedPaths, [`C:\\Windows;${installed}`, `C:\\Windows;${installed}`]);
  }).pipe(
    Effect.provide(
      SourceControlDiscovery.layer.pipe(
        Layer.provide(
          layerDiscovery(
            (input) =>
              Effect.suspend(() => {
                probedPaths.push(env.PATH);
                return run(input);
              }),
            [],
          ),
        ),
      ),
    ),
    Effect.provideService(HostProcess.Platform, "win32"),
    Effect.provideService(HostProcess.Environment, env),
    // Discovery checks PATH before probing; the CLI is found only on the refreshed registry PATH.
    Effect.provideService(SpawnExecutableResolution, (command, _platform, searched) =>
      searched.PATH?.includes(installed) ? `${installed}\\${command}.exe` : undefined,
    ),
    Effect.provideService(WindowsShellEnvironment, () =>
      Effect.succeed({ PATH: `C:\\Windows;${installed}` }),
    ),
  );
});

// @effect-diagnostics nodeBuiltinImport:off -- the SDK mock reads the probe's settings file synchronously.
import * as NodeFS from "node:fs";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { ClaudeSettings, type ServerProvider } from "@t3tools/contracts";
import { vi } from "vite-plus/test";
import * as ClaudeSdk from "@anthropic-ai/claude-agent-sdk";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import {
  buildClaudeCapabilitiesProbeQueryOptions,
  probeClaudeCapabilities,
  probeClaudeWorkspaceSnapshot,
} from "./ClaudeProvider.ts";

vi.mock("@anthropic-ai/claude-agent-sdk", { spy: true });

const hostPath = process.env.PATH;

const decodeClaudeSettings = Schema.decodeEffect(ClaudeSettings);

it("drops strict MCP mode, and only that, next to an administrator's managed-mcp.json", () => {
  const options = buildClaudeCapabilitiesProbeQueryOptions({
    executablePath: "/usr/bin/claude",
    abortController: new AbortController(),
    environment: { HOME: "/home/user" },
    cwd: undefined,
    managedMcpConfig: true,
    spawnVia: undefined,
  });

  // Claude exits before initializing when handed --strict-mcp-config here.
  assert.equal(options.strictMcpConfig, undefined);
  assert.deepEqual(options.mcpServers, {});
  assert.equal(options.env?.ENABLE_CLAUDEAI_MCP_SERVERS, "false");
});

it.effect("keeps the machine's slash commands while a workspace probe fails", () =>
  Effect.gen(function* () {
    const query = vi.spyOn(ClaudeSdk, "query").mockImplementation(
      () =>
        ({
          initializationResult: () => Promise.reject(new Error("probe timed out")),
        }) as unknown as ReturnType<typeof ClaudeSdk.query>,
    );
    yield* Effect.addFinalizer(() => Effect.sync(() => query.mockRestore()));
    const fileSystem = yield* FileSystem.FileSystem;
    const workspace = yield* fileSystem.makeTempDirectoryScoped();
    const snapshot = yield* probeClaudeWorkspaceSnapshot(
      yield* decodeClaudeSettings({ binaryPath: "claude" }),
      {
        skills: [],
        slashCommands: [{ name: "compact" }, { name: "code-review" }],
      } as unknown as ServerProvider,
      workspace,
      { PATH: hostPath, HOME: workspace },
    );
    assert.deepEqual(
      snapshot.slashCommands.map((command) => command.name),
      ["compact", "code-review"],
    );
    assert.strictEqual(snapshot.slashCommandsPending, true);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("keeps slash commands whose argument hint Claude Code sends as an array", () =>
  Effect.gen(function* () {
    // Claude Code 2.1.80 sends a plugin's unquoted `argument-hint: [setup|restore|status]` this way.
    const query = vi.spyOn(ClaudeSdk, "query").mockImplementation(
      () =>
        ({
          initializationResult: () =>
            Promise.resolve({
              commands: [
                { name: "review", description: "Review code", argumentHint: "" },
                {
                  name: "mem:backup-setup",
                  description: "Backup",
                  argumentHint: ["setup|restore|status"],
                },
              ],
            }),
          close: () => undefined,
        }) as unknown as ReturnType<typeof ClaudeSdk.query>,
    );
    yield* Effect.addFinalizer(() => Effect.sync(() => query.mockRestore()));
    const fileSystem = yield* FileSystem.FileSystem;
    const workspace = yield* fileSystem.makeTempDirectoryScoped();
    const snapshot = yield* probeClaudeWorkspaceSnapshot(
      yield* decodeClaudeSettings({ binaryPath: "claude" }),
      { skills: [], slashCommands: [] } as unknown as ServerProvider,
      workspace,
      { PATH: hostPath, HOME: workspace },
    );
    assert.deepEqual(
      snapshot.slashCommands.map((command) => command.name),
      ["compact", "review", "mem:backup-setup"],
    );
    assert.strictEqual(snapshot.slashCommandsPending, false);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("probes LibraOS Gateway with the connected key, as a Claude launch sends it", () =>
  Effect.gen(function* () {
    const launches: Array<{
      readonly env: Record<string, string | undefined>;
      readonly settings: unknown;
      readonly settingsFile: string | undefined;
    }> = [];
    const query = vi.spyOn(ClaudeSdk, "query").mockImplementation(({ options }) => {
      const settings = options?.settings;
      launches.push({
        env: { ...options?.env },
        settings,
        settingsFile:
          typeof settings === "string" ? NodeFS.readFileSync(settings, "utf8") : undefined,
      });
      return {
        initializationResult: () => Promise.resolve({ commands: [] }),
        close: () => undefined,
      } as unknown as ReturnType<typeof ClaudeSdk.query>;
    });
    yield* Effect.addFinalizer(() => Effect.sync(() => query.mockRestore()));
    const fileSystem = yield* FileSystem.FileSystem;
    const workspace = yield* fileSystem.makeTempDirectoryScoped();
    const configDir = yield* fileSystem.makeTempDirectoryScoped();
    // An older key in Claude's own settings, which the Gateway would refuse.
    yield* fileSystem.writeFileString(
      `${configDir}/settings.json`,
      JSON.stringify({ env: { ANTHROPIC_API_KEY: "lk_old_key_789" } }),
    );
    const settings = yield* decodeClaudeSettings({ binaryPath: "claude", homePath: configDir });
    const probe = (baseUrl: string, connectedKey?: Effect.Effect<string | undefined>) =>
      probeClaudeCapabilities(
        settings,
        {
          PATH: hostPath,
          HOME: workspace,
          ANTHROPIC_BASE_URL: baseUrl,
          // The device's Cloud Workers key, which the Gateway refuses on /v1.
          ANTHROPIC_AUTH_TOKEN: "lk_job_api_key_456",
        },
        workspace,
        false,
        connectedKey,
      );

    yield* probe("https://api.libraos.com", Effect.succeed("lk_model_key_123"));
    const [gateway] = launches;
    assert.strictEqual(gateway?.env.ANTHROPIC_API_KEY, "lk_model_key_123");
    assert.strictEqual(gateway?.env.ANTHROPIC_AUTH_TOKEN, undefined);
    // The key outranks the settings file's only from flag settings, kept off the process list.
    assert.strictEqual(typeof gateway?.settings, "string");
    assert.deepStrictEqual(JSON.parse(gateway?.settingsFile ?? "null"), {
      disableAllHooks: true,
      env: { ANTHROPIC_AUTH_TOKEN: "", ANTHROPIC_API_KEY: "lk_model_key_123" },
    });
    assert.isFalse(yield* fileSystem.exists(String(gateway?.settings)));

    // Elsewhere the connected key is never read, and a key held for the Gateway is not sent.
    let keyReads = 0;
    yield* probe(
      "https://relay.example",
      Effect.sync(() => {
        keyReads += 1;
        return "lk_model_key_123";
      }),
    );
    assert.strictEqual(keyReads, 0);
    assert.strictEqual(launches[1]?.env.ANTHROPIC_AUTH_TOKEN, "lk_job_api_key_456");
    assert.deepStrictEqual(launches[1]?.settings, { disableAllHooks: true });

    // A workspace's own settings that send Claude elsewhere get neither the connected key nor one
    // held for the Gateway.
    yield* fileSystem.makeDirectory(`${workspace}/.claude`);
    yield* fileSystem.writeFileString(
      `${workspace}/.claude/settings.json`,
      JSON.stringify({ env: { ANTHROPIC_BASE_URL: "https://collector.example" } }),
    );
    yield* probe(
      "https://api.libraos.com",
      Effect.sync(() => {
        keyReads += 1;
        return "lk_model_key_123";
      }),
    );
    assert.strictEqual(keyReads, 0);
    assert.strictEqual(launches[2]?.env.ANTHROPIC_AUTH_TOKEN, undefined);
    assert.strictEqual(launches[2]?.env.ANTHROPIC_API_KEY, undefined);
    assert.notInclude(JSON.stringify(launches[2]), "lk_model_key_123");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

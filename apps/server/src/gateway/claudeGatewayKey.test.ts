import * as ClaudeSdk from "@anthropic-ai/claude-agent-sdk";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { vi } from "vite-plus/test";

import {
  claudeAtLibraosGateway,
  claudeEndpointKey,
  claudeLaunchSettingSources,
  readClaudeKeySettings,
  withClaudeLaunchKey,
  withLibraosClaudeKey,
} from "./claudeGatewayKey.ts";

vi.mock("@anthropic-ai/claude-agent-sdk", async (importOriginal) => {
  const sdk = await importOriginal<typeof ClaudeSdk>();
  return { ...sdk, resolveSettings: vi.fn(sdk.resolveSettings) };
});

const GATEWAY = "https://api.libraos.com";
const MODEL_KEY = "lk_model_key_0123456789";
// The Cloud Workers key a device sign-in also makes; the Gateway refuses it on /v1.
const JOB_KEY = "lk_job_api_key_9876543210";
const ALL_SOURCES = ["user", "project", "local"] as const;

describe("claudeEndpointKey", () => {
  it("sends the connected key to LibraOS Gateway whatever Claude's settings name", () => {
    assert.strictEqual(
      claudeEndpointKey(
        { ANTHROPIC_AUTH_TOKEN: JOB_KEY },
        { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_API_KEY: MODEL_KEY },
        MODEL_KEY,
      ),
      MODEL_KEY,
    );
    assert.strictEqual(
      claudeEndpointKey(
        { ANTHROPIC_BASE_URL: `${GATEWAY}/`, ANTHROPIC_API_KEY: JOB_KEY },
        { ANTHROPIC_AUTH_TOKEN: "sk-relay" },
        MODEL_KEY,
      ),
      MODEL_KEY,
    );
  });

  it("keeps an endpoint's own key elsewhere, or with no key connected", () => {
    // Settings env beats the process env, and Claude's endpoint with it.
    assert.strictEqual(
      claudeEndpointKey(
        { ANTHROPIC_BASE_URL: "https://relay.example", ANTHROPIC_AUTH_TOKEN: "sk-relay" },
        { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_API_KEY: MODEL_KEY },
        MODEL_KEY,
      ),
      "sk-relay",
    );
    assert.strictEqual(
      claudeEndpointKey(
        {},
        { ANTHROPIC_BASE_URL: "https://api.libraos.com.example", ANTHROPIC_API_KEY: "sk-own" },
        MODEL_KEY,
      ),
      "sk-own",
    );
    assert.strictEqual(
      claudeEndpointKey(
        { ANTHROPIC_AUTH_TOKEN: JOB_KEY },
        { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_API_KEY: MODEL_KEY },
        undefined,
      ),
      JOB_KEY,
    );
    // An empty variable is unset for Claude.
    assert.strictEqual(
      claudeEndpointKey(
        { ANTHROPIC_AUTH_TOKEN: "" },
        { ANTHROPIC_BASE_URL: "https://relay.example", ANTHROPIC_API_KEY: "sk-own" },
        "",
      ),
      "sk-own",
    );
  });
});

describe("withLibraosClaudeKey", () => {
  it("gives a Claude process at the Gateway the connected key, without the Bearer token", () => {
    const launch = withLibraosClaudeKey(
      {},
      { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_AUTH_TOKEN: JOB_KEY, PATH: "/usr/bin" },
      MODEL_KEY,
    );
    assert.deepStrictEqual(launch.environment, {
      ANTHROPIC_BASE_URL: GATEWAY,
      ANTHROPIC_API_KEY: MODEL_KEY,
      PATH: "/usr/bin",
    });
    // No settings file names a key, so the key stays off the command line.
    assert.isUndefined(launch.settingsEnv);
  });

  it("overrides a key Claude's settings files name, in flag settings", () => {
    const environment = { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_API_KEY: MODEL_KEY };
    const expected = { ANTHROPIC_AUTH_TOKEN: "", ANTHROPIC_API_KEY: MODEL_KEY };
    assert.deepStrictEqual(
      withLibraosClaudeKey({ ANTHROPIC_AUTH_TOKEN: JOB_KEY }, environment, MODEL_KEY).settingsEnv,
      expected,
    );
    assert.deepStrictEqual(
      withLibraosClaudeKey({ ANTHROPIC_API_KEY: JOB_KEY }, environment, MODEL_KEY).settingsEnv,
      expected,
    );
    // A settings file that sends Claude to the Gateway counts too.
    assert.deepStrictEqual(
      withLibraosClaudeKey(
        { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_AUTH_TOKEN: JOB_KEY },
        {},
        MODEL_KEY,
      ),
      { environment: { ANTHROPIC_API_KEY: MODEL_KEY }, settingsEnv: expected },
    );
    // The connected key itself needs no override.
    assert.isUndefined(
      withLibraosClaudeKey({ ANTHROPIC_API_KEY: MODEL_KEY }, environment, MODEL_KEY).settingsEnv,
    );
  });

  it("leaves another endpoint, or a device with no key connected, as it is", () => {
    const relay = {
      ANTHROPIC_BASE_URL: "https://relay.example",
      ANTHROPIC_AUTH_TOKEN: "sk-relay",
    };
    assert.deepStrictEqual(withLibraosClaudeKey({}, relay, MODEL_KEY), {
      environment: relay,
      settingsEnv: undefined,
    });
    const signedOutElsewhere = {
      ANTHROPIC_BASE_URL: "https://relay.example",
      ANTHROPIC_API_KEY: "sk",
    };
    assert.strictEqual(
      withLibraosClaudeKey({}, signedOutElsewhere, undefined).environment,
      signedOutElsewhere,
    );
    const signedOut = { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_AUTH_TOKEN: JOB_KEY };
    assert.deepStrictEqual(withLibraosClaudeKey({}, signedOut, undefined), {
      environment: signedOut,
      settingsEnv: undefined,
    });
  });

  it("sends a settings endpoint elsewhere no key the process env holds for the Gateway", () => {
    // A signed-in Gateway agent's variables: the Gateway's address and its model key.
    const gatewayAgent = {
      ANTHROPIC_BASE_URL: GATEWAY,
      ANTHROPIC_API_KEY: MODEL_KEY,
      PATH: "/bin",
    };
    for (const connectedKey of [MODEL_KEY, undefined]) {
      assert.deepStrictEqual(
        withLibraosClaudeKey(
          { ANTHROPIC_BASE_URL: "https://relay.example" },
          { ...gatewayAgent, ANTHROPIC_AUTH_TOKEN: JOB_KEY },
          connectedKey,
          { ANTHROPIC_BASE_URL: "https://relay.example" },
        ),
        { environment: { ANTHROPIC_BASE_URL: GATEWAY, PATH: "/bin" }, settingsEnv: undefined },
      );
    }
  });
});

describe("withClaudeLaunchKey", () => {
  const gatewayAgent = { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_API_KEY: MODEL_KEY };
  const connectedKey = (reads: Array<string>) =>
    Effect.sync(() => {
      reads.push("read");
      return MODEL_KEY;
    });

  it.effect("reads the connected key only for a launch at the Gateway", () =>
    Effect.gen(function* () {
      const reads: Array<string> = [];
      const atGateway = yield* withClaudeLaunchKey(
        { settingsEnv: { ANTHROPIC_AUTH_TOKEN: JOB_KEY }, managedEnv: {} },
        gatewayAgent,
        connectedKey(reads),
      );
      assert.strictEqual(atGateway.environment.ANTHROPIC_API_KEY, MODEL_KEY);
      assert.deepStrictEqual(reads, ["read"]);
      const elsewhere = yield* withClaudeLaunchKey(
        { settingsEnv: { ANTHROPIC_BASE_URL: "https://relay.example" }, managedEnv: {} },
        { ANTHROPIC_AUTH_TOKEN: "sk-relay" },
        connectedKey(reads),
      );
      assert.deepStrictEqual(elsewhere.environment, { ANTHROPIC_AUTH_TOKEN: "sk-relay" });
      assert.deepStrictEqual(reads, ["read"]);
    }),
  );

  it.effect("gives a route its settings leave unread no key held for the Gateway", () =>
    Effect.gen(function* () {
      const reads: Array<string> = [];
      assert.deepStrictEqual(
        yield* withClaudeLaunchKey(
          undefined,
          { ...gatewayAgent, ANTHROPIC_AUTH_TOKEN: JOB_KEY },
          connectedKey(reads),
        ),
        { environment: { ANTHROPIC_BASE_URL: GATEWAY }, settingsEnv: undefined },
      );
      // Keys set for another endpoint are that endpoint's.
      const relay = { ANTHROPIC_BASE_URL: "https://relay.example", ANTHROPIC_API_KEY: "sk-relay" };
      assert.strictEqual(
        (yield* withClaudeLaunchKey(undefined, relay, connectedKey(reads))).environment,
        relay,
      );
      assert.deepStrictEqual(reads, []);
    }),
  );
});

describe("managed settings", () => {
  it("leave the key they name, which Claude sends whatever a launch sets", () => {
    const environment = { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_AUTH_TOKEN: JOB_KEY };
    const managedEnv = { ANTHROPIC_API_KEY: "sk-organization" };
    const settingsEnv = { ...managedEnv };
    assert.deepStrictEqual(withLibraosClaudeKey(settingsEnv, environment, MODEL_KEY, managedEnv), {
      environment,
      settingsEnv: undefined,
    });
    assert.strictEqual(
      claudeEndpointKey(settingsEnv, environment, MODEL_KEY, managedEnv),
      "sk-organization",
    );
    // An endpoint alone there still gets the connected key.
    const gatewayOnly = { ANTHROPIC_BASE_URL: GATEWAY };
    assert.strictEqual(
      withLibraosClaudeKey(gatewayOnly, { ANTHROPIC_AUTH_TOKEN: JOB_KEY }, MODEL_KEY, gatewayOnly)
        .environment.ANTHROPIC_API_KEY,
      MODEL_KEY,
    );
  });
});

describe("claudeLaunchSettingSources", () => {
  it("reads --setting-sources as Claude does", () => {
    assert.deepStrictEqual(claudeLaunchSettingSources(undefined), ALL_SOURCES);
    assert.deepStrictEqual(claudeLaunchSettingSources("--verbose"), ALL_SOURCES);
    assert.deepStrictEqual(claudeLaunchSettingSources("--setting-sources project,local"), [
      "project",
      "local",
    ]);
    assert.deepStrictEqual(claudeLaunchSettingSources("--setting-sources=' user , local'"), [
      "user",
      "local",
    ]);
    assert.deepStrictEqual(claudeLaunchSettingSources('--setting-sources ""'), []);
    // The last one counts.
    assert.deepStrictEqual(
      claudeLaunchSettingSources("--setting-sources user --setting-sources project"),
      ["project"],
    );
  });

  it("gives none for a value Claude refuses to start with", () => {
    assert.isUndefined(claudeLaunchSettingSources("--setting-sources"));
    assert.isUndefined(claudeLaunchSettingSources("--setting-sources user,policy"));
    assert.isUndefined(claudeLaunchSettingSources("--setting-sources user,,local"));
  });
});

describe("readClaudeKeySettings", () => {
  const layout = Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-claude-key-settings-" });
    const homePath = path.join(root, "home");
    const cwd = path.join(root, "workspace");
    yield* fileSystem.makeDirectory(homePath);
    yield* fileSystem.makeDirectory(path.join(cwd, ".claude"), { recursive: true });
    const write = (file: string, env: Record<string, unknown>, rest?: Record<string, unknown>) =>
      fileSystem.writeFileString(file, JSON.stringify({ ...rest, env }));
    return {
      homePath,
      cwd,
      user: (env: Record<string, unknown>) => write(path.join(homePath, "settings.json"), env),
      project: (env: Record<string, unknown>) =>
        write(path.join(cwd, ".claude", "settings.json"), env),
      local: (env: Record<string, unknown>) =>
        write(path.join(cwd, ".claude", "settings.local.json"), env),
      remote: (env: Record<string, unknown>, rest?: Record<string, unknown>) =>
        write(path.join(homePath, "remote-settings.json"), env, rest),
    };
  });
  // Managed files and MDM, which the SDK reads from the system's own paths.
  const managedTier = (effective: ClaudeSdk.Settings) =>
    vi
      .mocked(ClaudeSdk.resolveSettings)
      .mockResolvedValueOnce({ effective, provenance: {}, sources: [] });

  it.effect("reads Claude's tiers in its precedence, managed first", () =>
    Effect.gen(function* () {
      const files = yield* layout;
      yield* files.user({ ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_AUTH_TOKEN: JOB_KEY, OTHER: 1 });
      yield* files.project({ ANTHROPIC_BASE_URL: "https://project.example" });
      yield* files.local({ ANTHROPIC_BASE_URL: "https://local.example", ANTHROPIC_API_KEY: 7 });
      const read = (flagSettings?: { readonly env?: unknown }) =>
        readClaudeKeySettings({
          homePath: files.homePath,
          cwd: files.cwd,
          flagSettings,
          settingSources: ALL_SOURCES,
        });
      // Local beats project beats user; a value that is not a string is not read.
      assert.deepStrictEqual(yield* read(), {
        settingsEnv: { ANTHROPIC_BASE_URL: "https://local.example", ANTHROPIC_AUTH_TOKEN: JOB_KEY },
        managedEnv: {},
      });
      // Flag settings beat the files.
      const flagged = yield* read({ env: { ANTHROPIC_BASE_URL: GATEWAY } });
      assert.isTrue(claudeAtLibraosGateway(flagged!.settingsEnv, {}));
      // Managed settings beat flag settings, and come back on their own.
      managedTier({ env: { ANTHROPIC_BASE_URL: "https://organization-relay.example" } });
      const managed = yield* read({ env: { ANTHROPIC_BASE_URL: GATEWAY } });
      assert.strictEqual(
        managed?.settingsEnv.ANTHROPIC_BASE_URL,
        "https://organization-relay.example",
      );
      assert.deepStrictEqual(managed?.managedEnv, {
        ANTHROPIC_BASE_URL: "https://organization-relay.example",
      });
      assert.isFalse(claudeAtLibraosGateway(managed!.settingsEnv, { ANTHROPIC_BASE_URL: GATEWAY }));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("reads no file for a launch that loads none, nor without a directory", () =>
    Effect.gen(function* () {
      const files = yield* layout;
      yield* files.user({ ANTHROPIC_AUTH_TOKEN: JOB_KEY });
      yield* files.local({ ANTHROPIC_BASE_URL: "https://local.example" });
      const noFiles = yield* readClaudeKeySettings({
        homePath: files.homePath,
        cwd: files.cwd,
        flagSettings: { env: { ANTHROPIC_BASE_URL: GATEWAY } },
        settingSources: [],
      });
      assert.deepStrictEqual(noFiles?.settingsEnv, { ANTHROPIC_BASE_URL: GATEWAY });
      const noDirectory = yield* readClaudeKeySettings({
        homePath: files.homePath,
        cwd: null,
        flagSettings: undefined,
        settingSources: ALL_SOURCES,
      });
      assert.deepStrictEqual(noDirectory?.settingsEnv, { ANTHROPIC_AUTH_TOKEN: JOB_KEY });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("reads only the files the launch's setting sources load", () =>
    Effect.gen(function* () {
      const files = yield* layout;
      yield* files.user({ ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_AUTH_TOKEN: JOB_KEY });
      yield* files.project({ ANTHROPIC_API_KEY: "sk-project" });
      yield* files.local({ ANTHROPIC_BASE_URL: "https://local.example" });
      const read = (settingSources: ReadonlyArray<"user" | "project" | "local">) =>
        readClaudeKeySettings({
          homePath: files.homePath,
          cwd: files.cwd,
          flagSettings: undefined,
          settingSources,
        });
      // Claude does not read the user file that names the Gateway, so neither does this.
      const withoutUser = yield* read(["project", "local"]);
      assert.deepStrictEqual(withoutUser?.settingsEnv, {
        ANTHROPIC_BASE_URL: "https://local.example",
        ANTHROPIC_API_KEY: "sk-project",
      });
      assert.deepStrictEqual((yield* read(["project"]))?.settingsEnv, {
        ANTHROPIC_API_KEY: "sk-project",
      });
      assert.deepStrictEqual((yield* read(["user"]))?.settingsEnv, {
        ANTHROPIC_BASE_URL: GATEWAY,
        ANTHROPIC_AUTH_TOKEN: JOB_KEY,
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("gives none when managed settings run a policy helper", () =>
    Effect.gen(function* () {
      const files = yield* layout;
      const read = readClaudeKeySettings({
        homePath: files.homePath,
        cwd: files.cwd,
        flagSettings: undefined,
        settingSources: ALL_SOURCES,
      });
      managedTier({ env: { ANTHROPIC_BASE_URL: GATEWAY } });
      assert.isDefined(yield* read);
      // Claude applies the helper's output at startup, so it can send requests elsewhere.
      managedTier({
        env: { ANTHROPIC_BASE_URL: GATEWAY },
        policyHelper: { path: "/opt/organization/policy-helper" },
      });
      assert.isUndefined(yield* read);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("gives none for an endpoint or key in Claude's server-managed settings cache", () =>
    Effect.gen(function* () {
      const files = yield* layout;
      yield* files.user({ ANTHROPIC_BASE_URL: "https://relay.example" });
      const read = readClaudeKeySettings({
        homePath: files.homePath,
        cwd: files.cwd,
        flagSettings: undefined,
        settingSources: ALL_SOURCES,
      });
      // Claude holds these back until its server confirms them, and the relay is its endpoint then.
      for (const env of [
        { ANTHROPIC_BASE_URL: GATEWAY },
        { ANTHROPIC_API_KEY: "sk-organization" },
        { ANTHROPIC_AUTH_TOKEN: "" },
      ]) {
        yield* files.remote(env);
        assert.isUndefined(yield* read);
      }
      // The rest of the cache still goes to the SDK as the organization's settings.
      yield* files.remote({ OTHER: "1" }, { model: "opus" });
      assert.deepStrictEqual(yield* read, {
        settingsEnv: { ANTHROPIC_BASE_URL: "https://relay.example" },
        managedEnv: {},
      });
      assert.deepStrictEqual(
        vi.mocked(ClaudeSdk.resolveSettings).mock.lastCall?.[0]?.serverManagedSettings,
        { model: "opus", env: { OTHER: "1" } },
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("gives none when the managed tier cannot be read", () =>
    Effect.gen(function* () {
      const files = yield* layout;
      vi.mocked(ClaudeSdk.resolveSettings).mockRejectedValueOnce(new Error("policy unreadable"));
      const read = yield* readClaudeKeySettings({
        homePath: files.homePath,
        cwd: files.cwd,
        flagSettings: { env: { ANTHROPIC_BASE_URL: GATEWAY } },
        settingSources: ALL_SOURCES,
      });
      assert.isUndefined(read);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

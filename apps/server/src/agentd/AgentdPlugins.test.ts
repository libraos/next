// oxlint-disable effecttsgo/node-builtin-import -- the scripted hook reads its file as a hook process would.
import * as NodeFS from "node:fs";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { OrchestrationV2Command } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { createPendingAttachmentId, resolveAttachmentPath } from "../attachmentStore.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ClaudeAdapter from "../orchestration-v2/Adapters/ClaudeAdapter.ts";
import * as CodexAdapter from "../orchestration-v2/Adapters/CodexAdapter.ts";
import * as AgentdGitHubConnection from "./agentdGitHubConnection.ts";
import * as AgentdPlugins from "./AgentdPlugins.ts";
import { PLUGIN_CATALOG_BASE } from "./pluginCatalog.ts";

const PLUGIN_CATALOG_URL = `${PLUGIN_CATALOG_BASE}/catalog.json`;
import { gitBlobId } from "./skillCatalog.ts";

const COMMIT = "c".repeat(40);
const text = (value: string) => new TextEncoder().encode(value);
const reply = (json: object) => `#!/bin/sh\ncat >/dev/null\necho '${JSON.stringify(json)}'\n`;
const HOOKS: Record<string, string> = {
  pass: reply({ decision: "pass" }),
  rewrite: reply({ decision: "rewrite", message: { text: "[redacted]" } }),
  block: reply({ decision: "block", reason: "  contains a secret  " }),
  fails: "#!/bin/sh\ncat >/dev/null\nexit 3\n",
  junk: "#!/bin/sh\ncat >/dev/null\necho 'not json'\n",
  files: reply({ decision: "pass" }),
};
const manifest = (id: string) =>
  JSON.stringify({
    schemaVersion: 1,
    id,
    name: `Plugin ${id}`,
    version: "1.0.0",
    hooks: {
      "before-send": {
        command: ["./hook.sh"],
        ...(id === "files" ? { attachmentFiles: true } : {}),
      },
    },
  });
// Its setup runs in the plugin's folder: it writes to the plugin's data folder what it saw, and
// fails while the test has put a `fail` file there.
const SETUP_SCRIPT = `#!/bin/sh
data=../../../../data/setup
mkdir -p "$data"
cat > "$data/stdin"
echo "Step 1 of 1: writing the marker"
if [ -f "$data/fail" ]; then echo "error: told to fail" >&2; exit 4; fi
pwd > "$data/marker"
`;
const SETUP_DESCRIPTION = "Downloads nothing and needs no disk.";
const REPO_FILES: Record<string, Uint8Array> = {
  ...Object.fromEntries(
    Object.entries(HOOKS).flatMap(([id, script]) => [
      [`plugins/${id}/agentd-plugin.json`, text(manifest(id))],
      [`plugins/${id}/hook.sh`, text(script)],
    ]),
  ),
  "plugins/setup/agentd-plugin.json": text(
    JSON.stringify({
      ...JSON.parse(manifest("setup")),
      setup: { command: ["./setup.sh"], description: SETUP_DESCRIPTION },
    }),
  ),
  "plugins/setup/hook.sh": text(HOOKS.pass!),
  "plugins/setup/setup.sh": text(SETUP_SCRIPT),
  // The outreach shape: a URL setting as env, its API key as a file.
  "plugins/mcp/agentd-plugin.json": text(
    JSON.stringify({
      schemaVersion: 1,
      id: "mcp",
      name: "Plugin mcp",
      version: "1.0.0",
      settings: [
        { name: "outreach_url", label: "Outreach URL", secret: false },
        { name: "outreach_token", label: "API key", secret: true },
      ],
      contributes: {
        mcpServers: {
          outreach: {
            command: "./server.sh",
            args: ["mcp"],
            env: { OUTREACH_LOG: "quiet" },
            settings: {
              OUTREACH_URL: "outreach_url",
              OUTREACH_API_KEY_FILE: { setting: "outreach_token", file: true },
            },
          },
        },
      },
    }),
  ),
  "plugins/mcp/server.sh": text("#!/bin/sh\nexit 0\n"),
  // The same plugin as a Claude plugin folder with its sidecar.
  "plugins/claude/.claude-plugin/plugin.json": text(
    JSON.stringify({
      name: "claude",
      displayName: "Plugin claude",
      version: "1.0.0",
      userConfig: {
        outreach_url: { type: "string", title: "Outreach URL" },
        outreach_token_file: { type: "string", title: "API key" },
      },
    }),
  ),
  "plugins/claude/.mcp.json": text(
    JSON.stringify({
      mcpServers: {
        outreach: {
          command: "${CLAUDE_PLUGIN_ROOT}/bin/server.sh",
          args: ["mcp", "--data", "${CLAUDE_PLUGIN_DATA}"],
          env: {
            OUTREACH_URL: "${user_config.outreach_url}",
            OUTREACH_API_KEY_FILE: "${user_config.outreach_token_file}",
          },
        },
        docs: {
          type: "http",
          url: "https://docs.example/mcp",
          headers: { "X-Site": "${user_config.outreach_url}" },
        },
        feed: { type: "sse", url: "https://feed.example/sse" },
      },
    }),
  ),
  "plugins/claude/agentd-plugin.json": text(
    JSON.stringify({ schemaVersion: 2, secretFiles: ["outreach_token_file"] }),
  ),
  "plugins/claude/bin/server.sh": text("#!/bin/sh\nexit 0\n"),
  "plugins/claude/bin/helper.sh": text("#!/bin/sh\nexit 0\n"),
  "plugins/claude/skills/brief/SKILL.md": text("---\nname: brief\ndescription: d\n---\nBrief.\n"),
};
const MARKETPLACE_URL = `${PLUGIN_CATALOG_BASE}/.claude-plugin/marketplace.json`;
const MARKETPLACE = JSON.stringify({
  name: "libraos",
  owner: { name: "Owner" },
  plugins: [
    {
      name: "claude",
      displayName: "Plugin claude",
      description: "A test plugin",
      version: "1.0.0",
      author: { name: "Owner" },
      license: "MIT",
      source: {
        source: "git-subdir",
        url: "https://github.com/owner/repo",
        path: "plugins/claude",
        sha: COMMIT,
      },
      libraos: { reviewedAt: "2026-11-27" },
    },
  ],
});
const entry = (id: string) => ({
  id,
  name: `Plugin ${id}`,
  description: "A test plugin",
  author: "Owner",
  licence: "MIT",
  reviewedAt: "2026-11-01",
  version: "1.0.0",
  source: { url: "https://github.com/owner/repo", path: `plugins/${id}`, sha: COMMIT },
});
const CATALOG = JSON.stringify({
  version: 1,
  plugins: [...Object.keys(HOOKS), "setup", "mcp"].map(entry),
});
const TREE_URL = `https://api.github.com/repos/owner/repo/git/trees/${COMMIT}?recursive=1`;
const rawUrl = (path: string) => `https://raw.githubusercontent.com/owner/repo/${COMMIT}/${path}`;
const TREE = JSON.stringify({
  sha: "t".repeat(40),
  truncated: false,
  tree: Object.entries(REPO_FILES).map(([path, bytes]) => ({
    path,
    mode: path.endsWith("helper.sh") ? "100755" : "100644",
    type: "blob",
    sha: gitBlobId(bytes),
    size: bytes.byteLength,
  })),
});

const PROJECT = ProjectId.make("project-1");
const THREAD = ThreadId.make("thread-1");
const MESSAGE = MessageId.make("message-1");

const TIMED_OUT: ProcessRunner.ProcessRunOutput = {
  stdout: "",
  stderr: "",
  code: null,
  timedOut: true,
  stdoutTruncated: false,
  stderrTruncated: false,
  stdoutInvalidUtf8: false,
  stderrInvalidUtf8: false,
};
const timedOutRunner = Layer.succeed(ProcessRunner.ProcessRunner, {
  run: () => Effect.succeed(TIMED_OUT),
});

const harness = (
  runner: Layer.Layer<
    ProcessRunner.ProcessRunner,
    never,
    ChildProcessSpawner.ChildProcessSpawner
  > = ProcessRunner.layer,
  env: NodeJS.ProcessEnv = {},
  extraRoutes: Readonly<Record<string, string>> = {},
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const config = yield* ServerConfig.ServerConfig;
    const routes = new Map<string, string | Uint8Array>([
      ...Object.entries(extraRoutes),
      [PLUGIN_CATALOG_URL, CATALOG],
      [TREE_URL, TREE],
      ...Object.entries(REPO_FILES).map(([file, body]): [string, Uint8Array] => [
        rawUrl(file),
        body,
      ]),
    ]);
    const client = HttpClient.make((request) =>
      Effect.sync(() => {
        const body = routes.get(request.url);
        return HttpClientResponse.fromWeb(
          request,
          new Response(body ?? "", { status: body === undefined ? 404 : 200 }),
        );
      }),
    );
    // Built in the test's scope, so a setup it forks runs until the test ends.
    const context = yield* Layer.build(
      AgentdPlugins.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(HttpClient.HttpClient, client),
            Layer.succeed(HostProcess.HomeDirectory, config.baseDir),
            Layer.succeed(HostProcess.Environment, env),
            runner,
            Layer.succeed(AgentdGitHubConnection.AgentdGitHubConnection, {
              credential: () => Effect.succeedNone,
            }),
          ),
        ),
      ),
    );
    const service = Context.get(context, AgentdPlugins.AgentdPluginsService);
    const cache = path.join(config.stateDir, "plugins", "cache", "libraos");
    const enable = (id: string) =>
      service
        .install({ id })
        .pipe(Effect.andThen(service.setEnabled({ id, enabled: true })), Effect.orDie);
    const send = (overrides: Partial<AgentdPlugins.BeforeSendRequest> = {}) =>
      service
        .checkBeforeSend({
          projectId: PROJECT,
          threadId: THREAD,
          messageId: MESSAGE,
          text: "my password is hunter2",
          attachments: [],
          source: "web",
          ...overrides,
        })
        .pipe(Effect.flip);
    return { fs, path, config, service, cache, enable, send };
  });

const dependencies = ServerSecretStore.layer.pipe(
  Layer.provideMerge(ServerConfig.layerTest("/tmp", { prefix: "agentd-plugins-" })),
  Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
);

const dispatch = {
  type: "message.dispatch",
  commandId: CommandId.make("command-1"),
  threadId: THREAD,
  messageId: MESSAGE,
  text: "my password is hunter2",
  attachments: [],
  createdBy: "user",
  creationSource: "web",
} as unknown as OrchestrationV2Command;

it.effect("installs per version with a record, and remove deletes only what it wrote", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    const listed = yield* h.service.install({ id: "pass" });
    expect(listed.plugins.find((plugin) => plugin.id === "pass")).toMatchObject({
      installedVersion: "1.0.0",
      hooks: ["before-send"],
      enabled: false,
      state: "off",
    });
    expect(listed.plugins.find((plugin) => plugin.id === "pass")).not.toHaveProperty("setup");
    expect(listed.beforeSend).toBe(false);
    const folder = h.path.join(h.cache, "pass", "1.0.0");
    expect((yield* h.fs.readDirectory(folder)).toSorted()).toEqual([
      ".agentd-plugin-install.json",
      "agentd-plugin.json",
      "hook.sh",
    ]);
    expect(((yield* h.fs.stat(h.path.join(folder, "hook.sh"))).mode & 0o111) !== 0).toBe(true);

    const enabled = yield* h.service.setEnabled({ id: "pass", enabled: true });
    expect(enabled.beforeSend).toBe(true);
    const off = yield* h.service.setEnabled({ id: "pass", enabled: false, projectId: PROJECT });
    expect(off.plugins.find((plugin) => plugin.id === "pass")).toMatchObject({
      enabled: true,
      projectEnabled: false,
      state: "off",
    });
    expect(off.beforeSend).toBe(false);
    expect(yield* h.service.hasBeforeSend(PROJECT)).toBe(false);
    expect(yield* h.service.hasBeforeSend(ProjectId.make("project-2"))).toBe(true);

    yield* h.fs.writeFileString(h.path.join(folder, "mine.txt"), "not the install's");
    const removed = yield* h.service.remove({ id: "pass" });
    expect(removed.plugins.find((plugin) => plugin.id === "pass")?.state).toBe("absent");
    expect(yield* h.fs.readDirectory(folder)).toEqual(["mine.txt"]);
    expect(yield* h.service.hasBeforeSend(ProjectId.make("project-2"))).toBe(false);

    expect(
      (yield* h.service.setEnabled({ id: "pass", enabled: true }).pipe(Effect.flip)).reason,
    ).toBe("unknown");
    expect((yield* h.service.install({ id: "nope" }).pipe(Effect.flip)).reason).toBe("unknown");
  }).pipe(Effect.provide(dependencies)),
);

it.live("runs no hook and changes nothing when no plugin is enabled", () =>
  Effect.gen(function* () {
    const h = yield* harness(
      Layer.succeed(ProcessRunner.ProcessRunner, { run: () => Effect.die("no hook should run") }),
    );
    yield* h.service.install({ id: "block" });
    expect(yield* h.service.hasBeforeSend(PROJECT)).toBe(false);
    yield* h.service.checkBeforeSend({
      projectId: PROJECT,
      threadId: THREAD,
      messageId: MESSAGE,
      text: "hello",
      attachments: [],
      source: "web",
    });
  }).pipe(Effect.provide(dependencies)),
);

it.live("a pass hook lets the message go as it is", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    yield* h.enable("pass");
    yield* h.service.checkBeforeSend({
      projectId: PROJECT,
      threadId: THREAD,
      messageId: MESSAGE,
      text: "hello",
      attachments: [],
      source: "web",
    });
  }).pipe(Effect.provide(dependencies)),
);

it.live("the hook reads text attachments and is told which attachments it cannot read", () =>
  Effect.gen(function* () {
    const stdin: string[] = [];
    const h = yield* harness(
      Layer.succeed(ProcessRunner.ProcessRunner, {
        run: (input) => {
          stdin.push(input.stdin ?? "");
          return Effect.succeed({
            stdout: JSON.stringify({ decision: "pass" }),
            stderr: "",
            code: ChildProcessSpawner.ExitCode(0),
            timedOut: false,
            stdoutTruncated: false,
            stderrTruncated: false,
            stdoutInvalidUtf8: false,
            stderrInvalidUtf8: false,
          });
        },
      }),
    );
    yield* h.enable("pass");
    const textId = createPendingAttachmentId("txt");
    const binaryId = createPendingAttachmentId("bin");
    const attachments = [
      { type: "file", id: textId, name: "notes.txt", mimeType: "text/plain", sizeBytes: 5 },
      { type: "file", id: binaryId, name: "scan.pdf", mimeType: "application/pdf", sizeBytes: 3 },
    ] as unknown as ReadonlyArray<ChatAttachment>;
    for (const [attachment, bytes] of [
      [attachments[0]!, text("notes")],
      [attachments[1]!, new Uint8Array([0, 1, 2])],
    ] as const) {
      const file = resolveAttachmentPath({ attachmentsDir: h.config.attachmentsDir, attachment })!;
      yield* h.fs.makeDirectory(h.path.dirname(file), { recursive: true });
      yield* h.fs.writeFile(file, bytes);
    }
    yield* h.service.checkBeforeSend({
      projectId: PROJECT,
      threadId: THREAD,
      messageId: MESSAGE,
      text: "hello",
      attachments,
      source: "web",
    });
    expect(JSON.parse(stdin[0]!)).toMatchObject({
      message: { text: "hello", attachments: [{ id: textId, name: "notes.txt", text: "notes" }] },
    });
    // A hook that does not declare attachmentFiles gets the name only, as before.
    expect(JSON.parse(stdin[0]!).unshownAttachments).toEqual([{ id: binaryId, name: "scan.pdf" }]);
  }).pipe(Effect.provide(dependencies)),
);

it.live("block, a failed exit, invalid output and a missing hook stop the send with a reason", () =>
  Effect.gen(function* () {
    const cases = [
      ["block", "Plugin block: contains a secret"],
      ["fails", "Plugin fails failed (exit 3), so the message was not sent."],
      ["junk", "Plugin junk gave no usable answer, so the message was not sent."],
    ] as const;
    for (const [id, message] of cases) {
      const h = yield* harness();
      yield* h.enable(id);
      expect(yield* h.send()).toMatchObject({ reason: "blocked", message });
      yield* h.service.remove({ id });
    }
    const h = yield* harness();
    yield* h.enable("pass");
    yield* h.fs.remove(h.path.join(h.cache, "pass", "1.0.0", "hook.sh"));
    expect((yield* h.service.list({})).plugins.find((plugin) => plugin.id === "pass")?.state).toBe(
      "missing",
    );
    expect((yield* h.send()).message).toContain("its hook cannot be found");
  }).pipe(Effect.provide(dependencies)),
);

it.effect("a hook that does not answer in time stops the send", () =>
  Effect.gen(function* () {
    const h = yield* harness(timedOutRunner);
    yield* h.enable("pass");
    expect(yield* h.send()).toMatchObject({
      reason: "blocked",
      message: "Plugin pass did not answer in time, so the message was not sent.",
    });
  }).pipe(Effect.provide(dependencies)),
);

it.live("a rewrite without a person to review it stops the send", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    yield* h.enable("rewrite");
    const error = yield* h.send({ source: "mcp" });
    expect(error.reason).toBe("blocked");
    expect(yield* h.service.review({ threadId: THREAD, messageId: MESSAGE })).toBeNull();
  }).pipe(Effect.provide(dependencies)),
);

it.live(
  "a rewrite is held for review, and confirm returns the send with the confirmed content",
  () =>
    Effect.gen(function* () {
      const h = yield* harness();
      yield* h.enable("rewrite");
      const attachmentId = createPendingAttachmentId("txt");
      const attachments = [
        { type: "file", id: attachmentId, name: "notes.txt", mimeType: "text/plain", sizeBytes: 9 },
      ] as unknown as ReadonlyArray<ChatAttachment>;
      const file = resolveAttachmentPath({
        attachmentsDir: h.config.attachmentsDir,
        attachment: attachments[0]!,
      })!;
      yield* h.fs.makeDirectory(h.path.dirname(file), { recursive: true });
      yield* h.fs.writeFileString(file, "token=abc");
      const error = yield* h.send({ attachments, resend: { kind: "dispatch", command: dispatch } });
      expect(error.reason).toBe("review");

      const review = yield* h.service.review({ threadId: THREAD, messageId: MESSAGE });
      expect(review).toMatchObject({
        reviewId: error.reviewId,
        plugins: ["Plugin rewrite"],
        original: {
          text: "my password is hunter2",
          attachments: [{ id: attachmentId, name: "notes.txt", text: "token=abc" }],
        },
        proposed: { text: "[redacted]" },
        placeholders: [],
      });

      const resend = yield* h.service.confirm({
        reviewId: review!.reviewId,
        content: {
          text: "my password is [edited]",
          attachments: [{ id: attachmentId, name: "notes.txt", text: "token=***" }],
        },
      });
      expect(resend.kind === "dispatch" && resend.command).toMatchObject({
        type: "message.dispatch",
        text: "my password is [edited]",
        attachments: [{ id: attachmentId, sizeBytes: 9 }],
      });
      expect(yield* h.fs.readFileString(file)).toBe("token=***");
      expect(yield* h.service.review({ threadId: THREAD, messageId: MESSAGE })).toBeNull();
      // A hook that returns no map leaves the thread without one.
      expect(yield* h.service.placeholders(THREAD)).toEqual({});
      expect(
        (yield* h.service
          .confirm({ reviewId: review!.reviewId, content: review!.proposed })
          .pipe(Effect.flip)).reason,
      ).toBe("blocked");
    }).pipe(Effect.provide(dependencies)),
);

it.live("discard drops the held review", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    yield* h.enable("rewrite");
    const error = yield* h.send({ resend: { kind: "dispatch", command: dispatch } });
    yield* h.service.discard(error.reviewId!);
    expect(yield* h.service.review({ threadId: THREAD, messageId: MESSAGE })).toBeNull();
  }).pipe(Effect.provide(dependencies)),
);

it.live(
  "a plugin with setup is not ready until its setup exits 0, and cannot be turned on before",
  () =>
    Effect.gen(function* () {
      const h = yield* harness();
      const folder = h.path.join(h.cache, "setup", "1.0.0");
      const data = h.path.join(h.config.stateDir, "plugins", "data", "setup");
      const setupOf = (listed: { plugins: ReadonlyArray<{ id: string; setup?: unknown }> }) =>
        listed.plugins.find((plugin) => plugin.id === "setup")?.setup;

      const installed = yield* h.service.install({ id: "setup" });
      expect(setupOf(installed)).toEqual({ description: SETUP_DESCRIPTION, status: "needed" });
      expect(
        yield* h.service.setEnabled({ id: "setup", enabled: true }).pipe(Effect.flip),
      ).toMatchObject({ reason: "setup" });
      expect(
        (yield* h.service
          .setEnabled({ id: "setup", enabled: true, projectId: PROJECT })
          .pipe(Effect.flip)).reason,
      ).toBe("setup");

      yield* h.fs.makeDirectory(data, { recursive: true });
      yield* h.fs.writeFileString(h.path.join(data, "fail"), "");
      yield* h.service.setup({ id: "setup" });
      yield* h.service.setupDone("setup");
      expect(setupOf(yield* h.service.list({}))).toEqual({
        description: SETUP_DESCRIPTION,
        status: "failed",
        reason: "Plugin setup's setup failed (exit 4): error: told to fail",
      });
      expect(
        (yield* h.service.setEnabled({ id: "setup", enabled: true }).pipe(Effect.flip)).reason,
      ).toBe("setup");

      yield* h.fs.remove(h.path.join(data, "fail"));
      yield* h.service.setup({ id: "setup" });
      yield* h.service.setupDone("setup");
      expect(setupOf(yield* h.service.list({}))).toEqual({
        description: SETUP_DESCRIPTION,
        status: "ready",
      });
      expect((yield* h.fs.readFileString(h.path.join(data, "marker"))).trim()).toBe(
        yield* h.fs.realPath(folder),
      );
      expect(yield* h.fs.readFileString(h.path.join(data, "stdin"))).toBe("");
      const enabled = yield* h.service.setEnabled({ id: "setup", enabled: true });
      expect(enabled.plugins.find((plugin) => plugin.id === "setup")?.state).toBe("on");
      yield* h.service.checkBeforeSend({
        projectId: PROJECT,
        threadId: THREAD,
        messageId: MESSAGE,
        text: "hello",
        attachments: [],
        source: "web",
      });

      const other = h.path.join(h.config.stateDir, "plugins", "data", "other");
      yield* h.fs.makeDirectory(other, { recursive: true });
      yield* h.service.remove({ id: "setup", deleteData: true });
      expect(yield* h.fs.exists(data)).toBe(false);
      expect(yield* h.fs.exists(other)).toBe(true);
    }).pipe(Effect.provide(dependencies)),
);

it.live("removing keeps the data folder unless asked, and a reinstall needs setup again", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    const data = h.path.join(h.config.stateDir, "plugins", "data", "setup");
    yield* h.service.install({ id: "setup" });
    yield* h.service.setup({ id: "setup" });
    yield* h.service.setupDone("setup");
    yield* h.service.remove({ id: "setup" });
    expect(yield* h.fs.exists(h.path.join(data, "marker"))).toBe(true);
    const again = yield* h.service.install({ id: "setup" });
    expect(again.plugins.find((plugin) => plugin.id === "setup")?.setup).toMatchObject({
      status: "needed",
    });
  }).pipe(Effect.provide(dependencies)),
);

it.effect("setup runs like a hook but without the message, and a timeout leaves it not ready", () =>
  Effect.gen(function* () {
    const inputs: ProcessRunner.ProcessRunInput[] = [];
    const h = yield* harness(
      Layer.succeed(ProcessRunner.ProcessRunner, {
        run: (input) => {
          inputs.push(input);
          return Effect.succeed(TIMED_OUT);
        },
      }),
    );
    yield* h.service.install({ id: "setup" });
    yield* h.service.setup({ id: "setup" });
    yield* h.service.setupDone("setup");
    const listed = yield* h.service.list({});
    expect(listed.plugins.find((plugin) => plugin.id === "setup")?.setup).toMatchObject({
      status: "failed",
      reason: "Plugin setup's setup did not finish within 60 minutes. Set it up again to continue.",
    });
    const folder = h.path.join(h.cache, "setup", "1.0.0");
    expect(inputs[0]).toMatchObject({ cwd: folder, stdin: "", timeout: Duration.minutes(60) });
    expect(inputs[0]?.env).toBeUndefined();
    expect(
      (yield* h.service.setEnabled({ id: "setup", enabled: true }).pipe(Effect.flip)).reason,
    ).toBe("setup");
  }).pipe(Effect.provide(dependencies)),
);

it.effect("a plugin turned on before it declared setup stops sends until it is set up", () =>
  Effect.gen(function* () {
    const h = yield* harness(
      Layer.succeed(ProcessRunner.ProcessRunner, { run: () => Effect.die("no hook should run") }),
    );
    yield* h.service.install({ id: "setup" });
    yield* h.fs.writeFileString(
      h.path.join(h.config.stateDir, "plugins", "settings.json"),
      JSON.stringify({ enabled: { setup: true }, projects: {} }),
    );
    const listed = yield* h.service.list({});
    expect(listed.plugins.find((plugin) => plugin.id === "setup")?.state).toBe("missing");
    expect((yield* h.send()).message).toBe(
      "Plugin setup is turned on but not set up, so the message was not sent. Set it up in Settings, Plugins.",
    );
  }).pipe(Effect.provide(dependencies)),
);

const scriptedRunner = (answer: (stdin: Record<string, unknown>) => object, seen: unknown[]) =>
  Layer.succeed(ProcessRunner.ProcessRunner, {
    run: (input) => {
      const stdin = JSON.parse(input.stdin ?? "{}") as Record<string, unknown>;
      seen.push(stdin);
      return Effect.succeed({
        stdout: JSON.stringify(answer(stdin)),
        stderr: "",
        code: ChildProcessSpawner.ExitCode(0),
        timedOut: false,
        stdoutTruncated: false,
        stderrTruncated: false,
        stdoutInvalidUtf8: false,
        stderrInvalidUtf8: false,
      });
    },
  });

// Replaces each known name with its placeholder, numbering new ones after the map's, as redact does.
const NAMES = ["Maren Holloway", "Jonas Brekke"];
const namingHook = (stdin: Record<string, unknown>) => {
  const known = { ...(stdin.placeholders as Record<string, string>) };
  let text = (stdin.message as { text: string }).text;
  for (const name of NAMES) {
    if (!text.includes(name)) continue;
    const placeholder =
      Object.keys(known).find((key) => known[key] === name) ??
      `[PERSON_${Object.keys(known).length + 1}]`;
    known[placeholder] = name;
    text = text.replaceAll(name, placeholder);
  }
  return { decision: "rewrite", message: { text }, placeholders: known };
};

it.live(
  "a thread keeps one placeholder per person across sends, stored mode 600 until it is forgotten",
  () =>
    Effect.gen(function* () {
      const seen: Array<Record<string, unknown>> = [];
      const h = yield* harness(scriptedRunner(namingHook, seen));
      yield* h.enable("rewrite");
      const sendAndConfirm = Effect.fn("test.sendAndConfirm")(function* (
        text: string,
        messageId: string,
      ) {
        const id = MessageId.make(messageId);
        yield* h.send({ text, messageId: id, resend: { kind: "dispatch", command: dispatch } });
        const review = (yield* h.service.review({ threadId: THREAD, messageId: id }))!;
        const resend = yield* h.service.confirm({
          reviewId: review.reviewId,
          content: review.proposed,
        });
        return { review, resend };
      });

      const first = yield* sendAndConfirm("Lease for Maren Holloway.", "m-1");
      expect(seen[0]!.placeholders).toEqual({});
      expect(first.review.placeholders).toEqual([
        { placeholder: "[PERSON_1]", value: "Maren Holloway", new: true },
      ]);

      const second = yield* sendAndConfirm("Jonas Brekke owes Maren Holloway.", "m-2");
      expect(seen[1]!.placeholders).toEqual({ "[PERSON_1]": "Maren Holloway" });
      expect(second.review.proposed.text).toBe("[PERSON_2] owes [PERSON_1].");
      expect(second.review.placeholders).toEqual([
        { placeholder: "[PERSON_2]", value: "Jonas Brekke", new: true },
        { placeholder: "[PERSON_1]", value: "Maren Holloway", new: false },
      ]);
      // What goes on to the provider carries placeholders only.
      const sent = JSON.stringify(second.resend);
      for (const name of NAMES) expect(sent).not.toContain(name);

      expect(yield* h.service.placeholders(THREAD)).toEqual({
        "[PERSON_1]": "Maren Holloway",
        "[PERSON_2]": "Jonas Brekke",
      });
      expect(yield* h.service.placeholderThreads).toEqual([THREAD]);
      const folder = h.path.join(h.config.stateDir, "plugins", "placeholders");
      const [file] = yield* h.fs.readDirectory(folder);
      expect((yield* h.fs.stat(h.path.join(folder, file!))).mode & 0o777).toBe(0o600);
      const settings = yield* h.fs.readFileString(
        h.path.join(h.config.stateDir, "plugins", "settings.json"),
      );
      expect(settings).not.toContain("Maren");

      yield* h.service.forgetPlaceholders(THREAD);
      expect(yield* h.service.placeholders(THREAD)).toEqual({});
      expect(yield* h.fs.readDirectory(folder)).toEqual([]);
    }).pipe(Effect.provide(dependencies)),
);

// libraos/veil#5: a client seeds a new thread's title from the text as typed, so a confirmed
// rewrite takes the title again from the confirmed text; a title the caller chose stays.
it.live("a confirmed rewrite takes the thread's title from the confirmed text", () =>
  Effect.gen(function* () {
    const h = yield* harness(scriptedRunner(namingHook, []));
    yield* h.enable("rewrite");
    const typed = "Draft a note to Maren Holloway about her notice pay.";
    const confirmLaunch = Effect.fn("test.confirmLaunch")(function* (
      messageId: string,
      fields: Record<string, unknown>,
    ) {
      const id = MessageId.make(messageId);
      const input = {
        commandId: CommandId.make(`launch-${messageId}`),
        threadId: THREAD,
        projectId: "project-1",
        title: "Draft a note to Maren Holloway about her notice…",
        generateTitle: true,
        createdBy: "user",
        creationSource: "web",
        initialMessage: { messageId: id, text: typed, attachments: [] },
        ...fields,
      } as never;
      yield* h.send({ text: typed, messageId: id, resend: { kind: "launch", input } });
      const review = (yield* h.service.review({ threadId: THREAD, messageId: id }))!;
      const resend = yield* h.service.confirm({
        reviewId: review.reviewId,
        content: review.proposed,
      });
      return resend.kind === "launch" ? resend.input : null;
    });

    const seeded = yield* confirmLaunch("m-launch", {});
    expect(seeded?.title).toBe("Draft a note to [PERSON_1] about her notice pay.");
    expect(JSON.stringify(seeded)).not.toContain("Maren");

    const chosen = yield* confirmLaunch("m-chosen", { title: "Notice pay", titleRenamed: true });
    expect(chosen?.title).toBe("Notice pay");

    const id = MessageId.make("m-dispatch");
    yield* h.send({
      text: typed,
      messageId: id,
      resend: {
        kind: "dispatch",
        command: { ...dispatch, messageId: id, text: typed, titleSeed: "Draft a note to Maren" },
      } as never,
    });
    const review = (yield* h.service.review({ threadId: THREAD, messageId: id }))!;
    const resend = yield* h.service.confirm({
      reviewId: review.reviewId,
      content: review.proposed,
    });
    expect(resend.kind === "dispatch" && resend.command).toMatchObject({
      text: "Draft a note to [PERSON_1] about her notice pay.",
      titleSeed: "Draft a note to [PERSON_1] about her notice pay.",
    });
  }).pipe(Effect.provide(dependencies)),
);

it.live("a review numbered before another confirm took its placeholder must be sent again", () =>
  Effect.gen(function* () {
    const h = yield* harness(scriptedRunner(namingHook, []));
    yield* h.enable("rewrite");
    const held = [];
    for (const [text, id] of [
      ["Maren Holloway", "m-1"],
      ["Jonas Brekke", "m-2"],
    ] as const) {
      const messageId = MessageId.make(id);
      yield* h.send({ text, messageId, resend: { kind: "dispatch", command: dispatch } });
      held.push((yield* h.service.review({ threadId: THREAD, messageId }))!);
    }
    yield* h.service.confirm({ reviewId: held[0]!.reviewId, content: held[0]!.proposed });
    const error = yield* h.service
      .confirm({ reviewId: held[1]!.reviewId, content: held[1]!.proposed })
      .pipe(Effect.flip);
    expect(error.message).toContain("Send this message again");
    expect(yield* h.service.placeholders(THREAD)).toEqual({ "[PERSON_1]": "Maren Holloway" });
  }).pipe(Effect.provide(dependencies)),
);

// Reads the file the host points it at and answers with its text redacted, as redact does.
const SECRETS = ["Maren Holloway", "110105194912310021"];
const fileHook = (stdin: Record<string, unknown>) => {
  const placeholders = { "[PERSON_1]": SECRETS[0]!, "[ID_1]": SECRETS[1]! };
  const redact = (value: string) =>
    value.replaceAll(SECRETS[0]!, "[PERSON_1]").replaceAll(SECRETS[1]!, "[ID_1]");
  const unshown = stdin.unshownAttachments as Array<{ id: string; name: string; path?: string }>;
  return {
    decision: "rewrite",
    message: {
      text: redact((stdin.message as { text: string }).text),
      attachments: unshown.map((file) => ({
        id: file.id,
        name: `${file.name}.txt`,
        // A hook told no path still tries to answer with some text for the file.
        text:
          file.path === undefined
            ? "unread"
            : redact(NodeFS.readFileSync(file.path, "utf8").replace("\u0000", "")),
      })),
    },
    placeholders,
  };
};

it.live(
  "a file a hook replaced goes on as a new text upload and the file itself is deleted, not sent",
  () =>
    Effect.gen(function* () {
      const seen: Array<Record<string, unknown>> = [];
      const h = yield* harness(scriptedRunner(fileHook, seen));
      yield* h.enable("files");
      const cases = [
        ["lease.docx", "docx", "application/octet-stream"],
        ["intake.pdf", "pdf", "application/pdf"],
      ] as const;
      const attachments: ChatAttachment[] = [];
      const files: string[] = [];
      for (const [name, extension, mimeType] of cases) {
        const body = `Tenant ${SECRETS[0]}, ID ${SECRETS[1]}.`;
        const attachment = {
          type: "file",
          id: createPendingAttachmentId(extension),
          name,
          mimeType,
          sizeBytes: body.length,
        } as unknown as ChatAttachment;
        const file = resolveAttachmentPath({
          attachmentsDir: h.config.attachmentsDir,
          attachment,
        })!;
        yield* h.fs.makeDirectory(h.path.dirname(file), { recursive: true });
        // Stands for a binary file; the NUL keeps it from being shown as text.
        yield* h.fs.writeFileString(file, `${body}\u0000`);
        // Text the server extracted beside the upload must go too.
        yield* h.fs.writeFileString(`${file}.txt`, body);
        attachments.push(attachment);
        files.push(file);
      }
      const error = yield* h.send({
        text: `Summarise these for ${SECRETS[0]}.`,
        attachments,
        resend: { kind: "dispatch", command: dispatch },
      });
      expect(error.reason).toBe("review");
      expect((seen[0]!.unshownAttachments as unknown[])[0]).toEqual({
        id: attachments[0]!.id,
        name: "lease.docx",
        mimeType: "application/octet-stream",
        sizeBytes: attachments[0]!.sizeBytes,
        path: files[0],
      });

      const review = (yield* h.service.review({ threadId: THREAD, messageId: MESSAGE }))!;
      expect(review.original.attachments).toEqual([]);
      expect(review.replacedFiles).toEqual([
        { id: attachments[0]!.id, name: "lease.docx" },
        { id: attachments[1]!.id, name: "intake.pdf" },
      ]);
      expect(review.proposed).toEqual({
        text: "Summarise these for [PERSON_1].",
        attachments: [
          { id: attachments[0]!.id, name: "lease.docx.txt", text: "Tenant [PERSON_1], ID [ID_1]." },
          { id: attachments[1]!.id, name: "intake.pdf.txt", text: "Tenant [PERSON_1], ID [ID_1]." },
        ],
      });
      expect(review.placeholders.map((item) => item.placeholder)).toEqual(["[PERSON_1]", "[ID_1]"]);

      // The person edits the first file's text and leaves the second as proposed.
      const resend = yield* h.service.confirm({
        reviewId: review.reviewId,
        content: {
          text: review.proposed.text,
          attachments: [{ ...review.proposed.attachments[0]!, text: "Tenant [PERSON_1]." }],
        },
      });
      const sent =
        resend.kind === "dispatch" && resend.command.type === "message.dispatch"
          ? (resend.command.attachments ?? [])
          : [];
      expect(sent.map(({ type, name, mimeType }) => ({ type, name, mimeType }))).toEqual([
        { type: "file", name: "lease.docx.txt", mimeType: "text/plain" },
        { type: "file", name: "intake.pdf.txt", mimeType: "text/plain" },
      ]);
      const texts = [];
      for (const attachment of sent) {
        expect(attachment.id).toMatch(/^pending-[0-9a-f-]+-txt$/);
        const file = resolveAttachmentPath({
          attachmentsDir: h.config.attachmentsDir,
          attachment,
        })!;
        texts.push(yield* h.fs.readFileString(file));
        expect(attachment.sizeBytes).toBe(texts.at(-1)!.length);
      }
      expect(texts).toEqual(["Tenant [PERSON_1].", "Tenant [PERSON_1], ID [ID_1]."]);
      const out = JSON.stringify(resend) + texts.join("");
      for (const secret of SECRETS) expect(out).not.toContain(secret);
      for (const file of files) {
        expect(yield* h.fs.exists(file)).toBe(false);
        expect(yield* h.fs.exists(`${file}.txt`)).toBe(false);
      }
      expect(yield* h.service.placeholders(THREAD)).toEqual({
        "[PERSON_1]": SECRETS[0],
        "[ID_1]": SECRETS[1],
      });
    }).pipe(Effect.provide(dependencies)),
);

it.live("a hook that does not read files cannot replace one, and the send stops", () =>
  Effect.gen(function* () {
    const h = yield* harness(scriptedRunner(fileHook, []));
    yield* h.enable("rewrite");
    const attachment = {
      type: "file",
      id: createPendingAttachmentId("docx"),
      name: "lease.docx",
      mimeType: "application/octet-stream",
      sizeBytes: 3,
    } as unknown as ChatAttachment;
    const file = resolveAttachmentPath({ attachmentsDir: h.config.attachmentsDir, attachment })!;
    yield* h.fs.makeDirectory(h.path.dirname(file), { recursive: true });
    yield* h.fs.writeFile(file, new Uint8Array([0, 1, 2]));
    const error = yield* h.send({
      attachments: [attachment],
      resend: { kind: "dispatch", command: dispatch },
    });
    expect(error).toMatchObject({
      reason: "blocked",
      message: expect.stringContaining("no usable answer"),
    });
  }).pipe(Effect.provide(dependencies)),
);

it.effect("python3 falls back to py -3, then python, on Windows only, past a Store stub", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "agentd-hook-path-" });
    const stubs = path.join(root, "Microsoft", "WindowsApps");
    const store = path.join(root, "store", "Microsoft", "WindowsApps");
    yield* fs.makeDirectory(path.join(store, "PythonSoftwareFoundation.Python.3.12_x"), {
      recursive: true,
    });
    const file = Effect.fnUntraced(function* (dir: string, name: string) {
      const target = path.join(dir, name);
      yield* fs.makeDirectory(dir, { recursive: true });
      yield* fs.writeFileString(target, "");
      yield* fs.chmod(target, 0o755);
      return target;
    });
    const python3 = yield* file(path.join(root, "python3"), "python3.exe");
    const py = yield* file(path.join(root, "py"), "py.exe");
    const python = yield* file(path.join(root, "python"), "python.exe");
    const posix = yield* file(path.join(root, "posix"), "python3");
    yield* file(stubs, "python3.exe");
    yield* file(stubs, "python.exe");
    const storePython3 = yield* file(store, "python3.exe");
    const find = (platform: NodeJS.Platform, dirs: ReadonlyArray<string>) =>
      AgentdPlugins.findHookProgram(
        platform,
        { PATH: dirs.join(platform === "win32" ? ";" : ":"), PATHEXT: ".EXE" },
        "python3",
        ["hook.py"],
      );
    const dir = (name: string) => path.join(root, name);
    const cases: ReadonlyArray<
      readonly [NodeJS.Platform, ReadonlyArray<string>, { command: string; args: string[] } | null]
    > = [
      ["win32", [dir("py")], { command: py, args: ["-3", "hook.py"] }],
      ["win32", [dir("py"), dir("python3")], { command: python3, args: ["hook.py"] }],
      ["win32", [stubs, dir("py")], { command: py, args: ["-3", "hook.py"] }],
      ["win32", [stubs, dir("python")], { command: python, args: ["hook.py"] }],
      ["win32", [store, dir("py")], { command: storePython3, args: ["hook.py"] }],
      ["win32", [stubs], null],
      ["win32", [], null],
      ["linux", [dir("py"), dir("python")], null],
      ["linux", [dir("posix")], { command: posix, args: ["hook.py"] }],
    ];
    for (const [platform, dirs, expected] of cases) {
      expect(yield* find(platform, dirs), `${platform} ${dirs.join(" ")}`).toEqual(expected);
    }
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("a .py file runs through Python Next picks on Windows only, and as is elsewhere", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "agentd-launch-" });
    const file = Effect.fnUntraced(function* (dir: string, name: string) {
      const target = path.join(dir, name);
      yield* fs.makeDirectory(dir, { recursive: true });
      yield* fs.writeFileString(target, "");
      yield* fs.chmod(target, 0o755);
      return target;
    });
    const py = yield* file(path.join(root, "py"), "py.exe");
    const python = yield* file(path.join(root, "python"), "python.exe");
    const stubs = path.join(root, "Microsoft", "WindowsApps");
    yield* file(stubs, "python.exe");
    const engineOnPath = yield* file(path.join(root, "engine"), "libraos-engine.exe");
    const script = path.join(root, "plugin", "legal_mcp.py");
    const engine = path.join(root, "bundle", "agentd.exe");
    const launch = (
      platform: NodeJS.Platform,
      dirs: ReadonlyArray<string>,
      resolved: AgentdPlugins.ProgramLaunchInput,
      known: string | null = null,
    ) =>
      AgentdPlugins.launchProgram(
        platform,
        // A PYTHON setting or variable never chooses the interpreter: only PATH is read.
        {
          PATH: dirs.join(platform === "win32" ? ";" : ":"),
          PATHEXT: ".EXE",
          PYTHON: python,
        },
        resolved,
        known,
      );
    const scriptFile = { _tag: "File", path: script, args: ["-c", "x"] } as const;
    const cases: ReadonlyArray<
      readonly [
        string,
        NodeJS.Platform,
        ReadonlyArray<string>,
        AgentdPlugins.ProgramLaunchInput,
        string | null,
        AgentdPlugins.ProgramLaunch,
      ]
    > = [
      [
        "py -3 first",
        "win32",
        [path.join(root, "python"), path.join(root, "py")],
        scriptFile,
        null,
        { _tag: "Program", command: py, args: ["-3", script, "-c", "x"] },
      ],
      [
        "then python, past a Store stub",
        "win32",
        [stubs, path.join(root, "python")],
        scriptFile,
        null,
        { _tag: "Program", command: python, args: [script, "-c", "x"] },
      ],
      ["only a Store stub", "win32", [stubs], scriptFile, null, { _tag: "NoPython" }],
      ["no Python at all", "win32", [], scriptFile, null, { _tag: "NoPython" }],
      [
        "Linux runs the file itself",
        "linux",
        [path.join(root, "py"), path.join(root, "python")],
        scriptFile,
        null,
        { _tag: "Program", command: script, args: ["-c", "x"] },
      ],
      [
        "macOS runs the file itself",
        "darwin",
        [],
        scriptFile,
        null,
        { _tag: "Program", command: script, args: ["-c", "x"] },
      ],
      [
        "a .py name on PATH is not a plugin file and gets no interpreter",
        "win32",
        [path.join(root, "py")],
        { _tag: "Path", name: "tool.py", args: [] },
        null,
        { _tag: "NotFound" },
      ],
      [
        "the engine's name on PATH",
        "win32",
        [path.join(root, "engine")],
        { _tag: "Path", name: "libraos-engine", args: ["init"] },
        engine,
        { _tag: "Program", command: engineOnPath, args: ["init"] },
      ],
      [
        "the engine's name not on PATH runs the engine Next has",
        "win32",
        [],
        { _tag: "Path", name: "libraos-engine", args: ["init"] },
        engine,
        { _tag: "Program", command: engine, args: ["init"] },
      ],
      [
        "only for the engine's names",
        "win32",
        [],
        { _tag: "Path", name: "node", args: [] },
        engine,
        { _tag: "NotFound" },
      ],
    ];
    for (const [name, platform, dirs, resolved, known, expected] of cases) {
      expect(yield* launch(platform, dirs, resolved, known), name).toEqual(expected);
    }
    expect(AgentdPlugins.noPython("legal")).toBe(
      "legal is a Python script and Python 3 was not found. Install Python 3 from python.org (it adds the py launcher), then start a new thread.",
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("a setup gets the engine's path in LIBRAOS_ENGINE", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const bundle = yield* fs.makeTempDirectoryScoped({ prefix: "agentd-engine-" });
    const engine = path.join(bundle, "agentd");
    yield* fs.writeFileString(engine, "#!/bin/sh\n");
    yield* fs.chmod(engine, 0o755);
    const runs = (env: NodeJS.ProcessEnv) =>
      Effect.gen(function* () {
        const inputs: ProcessRunner.ProcessRunInput[] = [];
        const h = yield* harness(
          Layer.succeed(ProcessRunner.ProcessRunner, {
            run: (input) =>
              Effect.sync(() => {
                inputs.push(input);
                const done: ProcessRunner.ProcessRunOutput = {
                  ...TIMED_OUT,
                  code: ChildProcessSpawner.ExitCode(0),
                  timedOut: false,
                };
                return done;
              }),
          }),
          env,
        );
        yield* h.service.install({ id: "setup" });
        yield* h.service.setup({ id: "setup" });
        yield* h.service.setupDone("setup");
        return inputs;
      });
    const [given] = yield* runs({ AGENTD_BIN: engine, PATH: "" });
    expect(given?.env).toEqual({ [AgentdPlugins.LIBRAOS_ENGINE_ENV]: engine });
    const [none] = yield* runs({ PATH: "" });
    expect(none).toBeDefined();
    expect(none).not.toHaveProperty("env");
  }).pipe(Effect.provide(dependencies)),
);

it.effect("installs a Claude plugin from a marketplace and launches its server", () =>
  Effect.gen(function* () {
    const h = yield* harness(undefined, {}, { [MARKETPLACE_URL]: MARKETPLACE });
    // The marketplace is the catalogue when the repository has one.
    expect((yield* h.service.list({})).plugins.map((plugin) => plugin.id)).toEqual(["claude"]);
    yield* h.service.install({ id: "claude" });
    const folder = h.path.join(h.cache, "claude", "1.0.0");
    const listed = (yield* h.service.list({})).plugins.find((plugin) => plugin.id === "claude");
    expect(listed).toMatchObject({
      name: "Plugin claude",
      mcpServers: [
        {
          name: "outreach",
          command: "./bin/server.sh",
          env: ["OUTREACH_URL", "OUTREACH_API_KEY_FILE"],
          missing: ["outreach_url", "outreach_token_file"],
        },
        {
          name: "docs",
          command: "https://docs.example/mcp",
          env: ["X-Site"],
          missing: ["outreach_url"],
        },
        // Codex has no SSE transport, so only Claude, which loads the folder itself, reaches it.
        { name: "feed", command: "https://feed.example/sse", problem: expect.any(String) },
      ],
      settings: [
        { name: "outreach_url", secret: false, set: false },
        { name: "outreach_token_file", secret: true, set: false },
      ],
    });
    expect(yield* h.service.claudePlugins(PROJECT)).toEqual([]);
    // Codex is given every installed plugin's skills folder and told which skills are off.
    const skills = h.path.join(folder, "skills");
    const brief = { roots: [skills], off: [h.path.join(skills, "brief", "SKILL.md")] };
    expect(yield* h.service.pluginSkills(PROJECT)).toEqual(brief);
    yield* h.service.setEnabled({ id: "claude", enabled: true });
    expect(yield* h.service.pluginSkills(PROJECT)).toEqual({ roots: [skills], off: [] });
    yield* h.service.setEnabled({ id: "claude", enabled: false, projectId: PROJECT });
    expect(yield* h.service.pluginSkills(PROJECT)).toEqual(brief);
    yield* h.service.setEnabled({ id: "claude", enabled: true, projectId: PROJECT });
    expect(yield* h.service.mcpServers(PROJECT)).toEqual({});
    // Claude loads the folder for its skills before the server's settings are given.
    expect(yield* h.service.claudePlugins(PROJECT)).toEqual([
      { path: folder, name: "claude", options: {}, ownServers: ["outreach"] },
    ]);
    yield* h.service.setSettings({
      id: "claude",
      values: { outreach_url: "https://outreach.example", outreach_token_file: "key-1" },
    });
    const keyFile = h.path.join(
      h.config.stateDir,
      "plugins",
      "secret-files",
      "claude",
      "outreach_token_file",
    );
    expect(yield* h.service.mcpServers(PROJECT)).toEqual({
      docs: { url: "https://docs.example/mcp", headers: { "X-Site": "https://outreach.example" } },
      outreach: {
        command: h.path.join(folder, "bin", "server.sh"),
        args: ["mcp", "--data", h.path.join(h.config.stateDir, "plugins", "data", "claude")],
        env: { OUTREACH_URL: "https://outreach.example", OUTREACH_API_KEY_FILE: keyFile },
      },
    });
    expect(yield* h.fs.readFileString(keyFile)).toBe("key-1");
    // Claude gets the secret's file, never its value, and is told which server not to start.
    expect(yield* h.service.claudePlugins(PROJECT)).toEqual([
      {
        path: folder,
        name: "claude",
        options: { outreach_url: "https://outreach.example", outreach_token_file: keyFile },
        ownServers: ["outreach"],
      },
    ]);
    // A second Claude plugin of the same name cannot be on with it: Claude would mix their parts.
    const twin = h.path.join(h.config.baseDir, "twin");
    yield* h.fs.makeDirectory(h.path.join(twin, ".claude-plugin"), { recursive: true });
    yield* h.fs.writeFileString(
      h.path.join(twin, ".claude-plugin", "plugin.json"),
      JSON.stringify({ name: "claude", version: "0.0.1" }),
    );
    yield* h.service.setDeveloperMode({ enabled: true });
    yield* h.service.addLocal({ path: twin });
    expect(
      yield* h.service.setEnabled({ id: "local~claude", enabled: true }).pipe(Effect.flip),
    ).toMatchObject({ reason: "invalid" });
    // The server's file and a file git marks as run are executable; nothing else is.
    const mode = (file: string) =>
      h.fs.stat(h.path.join(folder, file)).pipe(Effect.map((stat) => stat.mode & 0o111));
    expect(yield* mode("bin/server.sh")).not.toBe(0);
    expect(yield* mode("bin/helper.sh")).not.toBe(0);
    expect(yield* mode(".mcp.json")).toBe(0);
  }).pipe(Effect.provide(dependencies)),
);

it.effect("updating a plugin the catalogue renamed keeps its switches and values", () =>
  Effect.gen(function* () {
    const old = yield* harness();
    yield* old.service.install({ id: "mcp" });
    yield* old.service.setSettings({
      id: "mcp",
      values: { outreach_url: "https://outreach.example", outreach_token: "key-1" },
    });
    yield* old.service.setEnabled({ id: "mcp", enabled: true });
    yield* old.service.setEnabled({ id: "mcp", enabled: false, projectId: PROJECT });
    yield* TestClock.adjust("25 hours");
    const renamed = JSON.parse(MARKETPLACE) as { plugins: Array<Record<string, unknown>> };
    renamed.plugins[0]!.libraos = { reviewedAt: "2026-11-27", renamedFrom: "mcp" };
    const h = yield* harness(undefined, {}, { [MARKETPLACE_URL]: JSON.stringify(renamed) });
    // One row, under the id the person installed, until they update it.
    expect((yield* h.service.list({})).plugins.map((plugin) => plugin.id)).toEqual(["mcp"]);
    const after = (yield* h.service.install({ id: "mcp" })).plugins;
    expect(after.map((plugin) => plugin.id)).toEqual(["claude"]);
    expect(after[0]).toMatchObject({
      installedVersion: "1.0.0",
      enabled: true,
      settings: [
        { name: "outreach_url", secret: false, set: true },
        { name: "outreach_token_file", secret: true, set: false },
      ],
    });
    expect((yield* h.service.list({ projectId: PROJECT })).plugins[0]).toMatchObject({
      projectEnabled: false,
    });
    expect(yield* h.fs.exists(h.path.join(h.cache, "mcp"))).toBe(false);
  }).pipe(Effect.provide(dependencies)),
);

it.effect("attaches a plugin's MCP servers to Claude and Codex launches only where it is on", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    const SENTINEL = "sentinel-key-6f1e2d";
    const other = ProjectId.make("project-2");
    yield* h.service.install({ id: "mcp" });
    const listed = (yield* h.service.list({})).plugins.find((plugin) => plugin.id === "mcp");
    expect(listed).toMatchObject({
      hooks: [],
      mcpServers: [
        {
          name: "outreach",
          command: "./server.sh",
          args: ["mcp"],
          env: ["OUTREACH_LOG", "OUTREACH_URL", "OUTREACH_API_KEY_FILE"],
          missing: ["outreach_url", "outreach_token"],
        },
      ],
      settings: [
        { name: "outreach_url", secret: false, set: false },
        { name: "outreach_token", secret: true, set: false },
      ],
    });
    yield* h.service.setEnabled({ id: "mcp", enabled: true });
    // On, but a server missing a setting is not given to anyone.
    expect(yield* h.service.mcpServers(PROJECT)).toEqual({});

    const saved = yield* h.service.setSettings({
      id: "mcp",
      values: { outreach_url: "https://outreach.example", outreach_token: SENTINEL },
    });
    expect(saved.plugins.find((plugin) => plugin.id === "mcp")?.settings).toEqual([
      {
        name: "outreach_url",
        label: "Outreach URL",
        secret: false,
        value: "https://outreach.example",
        set: true,
      },
      { name: "outreach_token", label: "API key", secret: true, set: true },
    ]);
    expect(
      (yield* h.service.setSettings({ id: "mcp", values: { nope: "x" } }).pipe(Effect.flip)).reason,
    ).toBe("invalid");
    yield* h.service.setEnabled({ id: "mcp", enabled: false, projectId: other });

    const servers = yield* h.service.mcpServers(PROJECT);
    const keyFile = h.path.join(
      h.config.stateDir,
      "plugins",
      "secret-files",
      "mcp",
      "outreach_token",
    );
    expect(servers).toEqual({
      outreach: {
        command: h.path.join(h.cache, "mcp", "1.0.0", "server.sh"),
        args: ["mcp"],
        env: {
          OUTREACH_LOG: "quiet",
          OUTREACH_URL: "https://outreach.example",
          OUTREACH_API_KEY_FILE: keyFile,
        },
      },
    });
    expect(yield* h.fs.readFileString(keyFile)).toBe(SENTINEL);
    expect((yield* h.fs.stat(keyFile)).mode & 0o777).toBe(0o600);
    expect(yield* h.service.mcpServers(other)).toEqual({});

    const mcpSession = {
      environmentId: EnvironmentId.make("environment-1"),
      threadId: THREAD,
      providerSessionId: "mcp-session-1",
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      endpoint: "http://127.0.0.1:43123/mcp",
      authorizationHeader: "Bearer t",
      browserToolsAvailable: true,
    };
    const launches = (pluginMcpServers: typeof servers) => ({
      claude: ClaudeAdapter.claudeMcpQueryOverrides({
        mcpSession,
        readOnlySandbox: false,
        pluginMcpServers,
      }).mcpServers,
      codex: CodexAdapter.codexThreadRuntimeParams({
        threadId: THREAD,
        mcpSession,
        pluginMcpServers,
      }).config,
    });
    const on = launches(servers);
    expect(on.claude?.outreach).toEqual({ type: "stdio", ...servers.outreach });
    expect(on.codex["mcp_servers.outreach"]).toMatchObject({
      command: h.path.join(h.cache, "mcp", "1.0.0", "server.sh"),
      env: { OUTREACH_LOG: "quiet", T3CODE_THREAD_ID: THREAD },
    });
    // Claude loads a plugin's remote server from the plugin folder; Codex is given its URL.
    const remote = launches({ docs: { url: "https://docs.example/mcp", headers: { A: "b" } } });
    expect(remote.claude).not.toHaveProperty("docs");
    expect(remote.codex["mcp_servers.docs"]).toEqual({
      url: "https://docs.example/mcp",
      http_headers: { A: "b" },
    });
    const off = launches(yield* h.service.mcpServers(other));
    expect(off.claude).not.toHaveProperty("outreach");
    expect(off.codex).not.toHaveProperty("mcp_servers.outreach");

    // The key is only in the secret store and the server's key file: not in a setting, the
    // listing a client gets, or what either provider is launched with.
    const settingsText = yield* h.fs.readFileString(
      h.path.join(h.config.stateDir, "plugins", "settings.json"),
    );
    for (const seen of [
      settingsText,
      JSON.stringify(yield* h.service.list({ projectId: PROJECT })),
      JSON.stringify(on),
    ]) {
      expect(seen).not.toContain(SENTINEL);
    }
    // Nothing is written to the user's own agent configuration in this run's home.
    for (const file of [".claude.json", ".claude/settings.json", ".codex/config.toml"]) {
      expect(yield* h.fs.exists(h.path.join(h.config.baseDir, file))).toBe(false);
    }

    yield* h.service.remove({ id: "mcp" });
    expect(yield* h.fs.exists(keyFile)).toBe(false);
    yield* h.service.install({ id: "mcp" });
    expect(
      (yield* h.service.list({})).plugins.find((plugin) => plugin.id === "mcp")?.settings,
    ).toMatchObject([{ set: false }, { set: false }]);
  }).pipe(Effect.provide(dependencies)),
);

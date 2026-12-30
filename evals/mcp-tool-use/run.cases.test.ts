// oxlint-disable effecttsgo/node-builtin-import -- reads the cases, the runner's sources and the captures synchronously at module load
import * as NodeFS from "node:fs";
import * as NodeZlib from "node:zlib";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { APP_MCP_SERVER_NAME } from "@t3tools/shared/t3McpToolPresentation";
import { assert, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import {
  buildBase,
  buildMessages,
  makeSample,
  McpToolUseCase,
  normalizeToolName,
  withBackgroundWait,
  withDevices,
  withEngine,
} from "./run.ts";

const here = (path: string) => new URL(`./${path}`, import.meta.url);
const decodeCase = Schema.decodeUnknownSync(Schema.fromJsonString(McpToolUseCase));
const cases = NodeFS.readdirSync(here("cases"))
  .filter((name) => name.endsWith(".ndjson"))
  .flatMap((name) => NodeFS.readFileSync(here(`cases/${name}`), "utf8").split("\n"))
  .filter((line) => line.trim() !== "")
  .map((line) => decodeCase(line));
const capture = JSON.parse(
  NodeZlib.gunzipSync(NodeFS.readFileSync(here("templates/claude.json.gz"))).toString(),
).request.provider_native;
const bases = new Map<string, ReturnType<typeof buildBase>>();
const base = ({ setup }: Pick<McpToolUseCase, "setup">) => {
  const key = [setup.role, setup.forge, setup.world?.agentFeedback].join();
  const built = bases.get(key) ?? buildFor(setup);
  bases.set(key, built);
  return built;
};
const buildFor = (setup: McpToolUseCase["setup"]) =>
  buildBase(capture, {
    model: "claude-sonnet-5-5",
    keepUserInstructions: false,
    subagent: setup.role === "delegated-child",
    nativeSubagent: setup.role === "native-subagent",
    forge: setup.forge !== false,
    ...(setup.world?.agentFeedback ? { agentFeedback: setup.world.agentFeedback } : {}),
  });
const full = base({ setup: { role: "top", world: { agentFeedback: "auto" } } });
const APP_PREFIX = `mcp__${APP_MCP_SERVER_NAME}__`;
const appTools = new Set(full.t3.map((tool) => tool.name.slice(APP_PREFIX.length)));

/**
 * The app hides this tool from a delegated child and refuses the call. Six upstream cases still
 * forbid or mock it there, beside the checks that decide them.
 */
const HIDDEN_FROM_CHILD = "watch_pull_request";

/**
 * The tools a case's checks and mocks name. One its thread is not offered can never match a call.
 * The other checks (`linked`, `newThreads`, `device`, `secret`, `fileLinks`) hold no tool names.
 */
const namedTools = ({ setup, expect, expectRaw }: McpToolUseCase) => [
  ...Object.keys(setup.mocks ?? {}),
  ...[expect, ...(expectRaw ? [expectRaw] : [])].flatMap((checks) => [
    ...(checks.callsMustNot ?? []).map((call) => call.tool),
    ...(checks.notCalls ?? []),
    ...(checks.order ?? []),
    ...(checks.endsTurnAfter === undefined ? [] : [checks.endsTurnAfter]),
    ...[checks, ...(checks.anyOf ?? [])].flatMap((some) => [
      ...[...(some.calls ?? []), ...(some.distinctCalls ?? [])].map((call) => call.tool),
      ...Object.keys({ ...some.minCalls, ...some.maxCalls }).filter((tool) => tool !== "*"),
    ]),
  ]),
];

it.effect("every case builds, and its checks and mocks name tools its thread is offered", () =>
  Effect.gen(function* () {
    const problems: Array<string> = [];
    for (const testCase of cases) {
      const own = withEngine(base(testCase), testCase);
      const sample = makeSample(testCase, own);
      // The simulators start a server each, so only the cases that replay their results run them.
      const replays = testCase.setup.priorTurns?.some((turn) =>
        turn.toolCalls?.some((call) => call.result === "default"),
      );
      if (replays) {
        yield* withDevices(sample);
        yield* withBackgroundWait(sample);
      }
      yield* Effect.sync(() => buildMessages(sample)).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => problems.push(`build: ${Cause.pretty(cause).split("\n")[0]}`)),
        ),
      );
      const offered = new Set(
        [...own.nativeTools, ...own.deferred].map((tool) => normalizeToolName(tool.name)),
      );
      if (testCase.setup.role === "delegated-child") offered.add(HIDDEN_FROM_CHILD);
      for (const tool of new Set(namedTools(testCase).flatMap((name) => name.split("|")))) {
        if (!offered.has(tool)) problems.push(`name: ${testCase.id}: is not offered ${tool}`);
      }
      // Prompts, prior text, results and patterns too: the model and the graders read them.
      const { setup, prompt, expect, expectRaw } = testCase;
      const text = JSON.stringify({ setup, prompt, expect, expectRaw });
      for (const [name] of text.matchAll(/(?<!__)t3_[a-z]+(?:_[a-z]+)*/g)) {
        if (!appTools.has(name)) problems.push(`text: ${testCase.id}: mentions ${name}`);
      }
    }
    assert.deepEqual([...new Set(problems)], []);
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it("resolves upstream's tool names without touching other names or losing a check", () => {
  const [example] = cases;
  const decode = Schema.decodeUnknownSync(McpToolUseCase);
  const call = (tool: string) => ({ tool, input: {}, result: "", resultFile: "t3_thread_send" });
  const resolved = decode({
    ...example,
    setup: {
      role: "top",
      priorTurns: [
        {
          role: "assistant",
          toolCalls: [call("t3_thread_send"), call("mcp__linear__t3_thread_send")],
        },
      ],
      world: { files: { "a.md": "t3_thread_send" } },
      mocks: { t3_thread_send: "Call t3_thread_read.", t3_widget_set: "default" },
    },
    prompt: "See docs/t3_thread_send.md, then t3_thread_send.",
    expect: {
      calls: [{ tool: "t3_thread_send|Bash" }],
      textMust: ["\\bt3_thread_send\\b"],
      maxCalls: { t3_thread_send: 1 },
    },
  });
  assert.deepEqual(resolved.setup, {
    role: "top",
    priorTurns: [
      { role: "assistant", toolCalls: [call("thread_send"), call("mcp__linear__t3_thread_send")] },
    ],
    world: { files: { "a.md": "t3_thread_send" } },
    mocks: { thread_send: "Call thread_read.", t3_widget_set: "default" },
  });
  assert.strictEqual(resolved.prompt, "See docs/t3_thread_send.md, then thread_send.");
  assert.deepEqual(resolved.expect, {
    calls: [{ tool: "thread_send|Bash" }],
    textMust: ["\\bthread_send\\b"],
    maxCalls: { thread_send: 1 },
  });
  const both = { t3_thread_send: 1, thread_send: 2 };
  assert.throws(() => decode({ ...example, expect: { maxCalls: both } }), /Two keys name one tool/);
  assert.throws(
    () => decode({ ...example, setup: { role: "top", mocks: both } }),
    /Two keys name one tool/,
  );
});

it("offers each app tool once, under the app's server name", () => {
  const names = (tools: ReadonlyArray<{ readonly name: string }>) => tools.map(({ name }) => name);
  const listed = full.system.flatMap((block) => String(block.text).match(/^mcp__\S+$/gm) ?? []);
  // `deferred` is what ToolSearch can load, the always-loaded tools included.
  const lists = [[...names(full.nativeTools), ...listed], names(full.deferred)];
  for (const offered of lists) {
    const app = offered.flatMap((name) => {
      const bare = /^mcp__.+?__(.+)$/.exec(name)?.[1];
      if (bare === undefined) return [];
      return appTools.has(bare) || appTools.has(bare.replace(/^t3_/, "")) ? [name] : [];
    });
    assert.deepEqual(
      app.toSorted(),
      [...appTools].map((name) => `${APP_PREFIX}${name}`).toSorted(),
    );
  }
});

it("the runner and graders name this checkout's tools", () => {
  const unknown = NodeFS.readdirSync(here("."))
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .flatMap((name) =>
      [...NodeFS.readFileSync(here(name), "utf8").matchAll(/"(t3_[a-z_]+)"/g)].flatMap(([, tool]) =>
        appTools.has(tool!) ? [] : [`${name}: ${tool}`],
      ),
    );
  assert.deepEqual([...new Set(unknown)], []);
});

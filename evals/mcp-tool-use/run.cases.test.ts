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

/** The tools a case's checks and mocks name. A name no tool has can never match a call. */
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

it.effect("every case builds, and its checks and mocks name tools a model can call", () =>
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
      const known = new Set(
        [...withEngine(full, testCase).nativeTools, ...full.deferred].map((tool) =>
          normalizeToolName(tool.name),
        ),
      );
      for (const tool of new Set(namedTools(testCase).flatMap((name) => name.split("|")))) {
        if (!known.has(tool)) problems.push(`name: ${testCase.id}: no tool is named ${tool}`);
      }
      // Prompts, prior text, results and patterns too: the model and the graders read them.
      const { setup, prompt, expect, expectRaw } = testCase;
      const text = JSON.stringify({ setup, prompt, expect, expectRaw });
      for (const [name] of text.matchAll(/t3_[a-z]+(?:_[a-z]+)*/g)) {
        if (!appTools.has(name)) problems.push(`text: ${testCase.id}: mentions ${name}`);
      }
    }
    assert.deepEqual([...new Set(problems)], []);
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it("offers the app's tools once, under the app's server name", () => {
  const offered = [...full.nativeTools, ...full.deferred].map((tool) => tool.name);
  const listed = full.system.flatMap((block) => String(block.text).match(/^mcp__\S+$/gm) ?? []);
  assert.isAbove(listed.length, 0);
  const elsewhere = [...offered, ...listed].filter(
    (name) => !name.startsWith(APP_PREFIX) && appTools.has(name.replace(/^mcp__.+?__(?:t3_)?/, "")),
  );
  assert.deepEqual(elsewhere, []);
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

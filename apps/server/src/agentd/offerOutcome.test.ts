import { RunId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { offerAttempt } from "./offerOutcome.ts";

// A wrong "refused" or "accepted" here lets a paid task run twice, and a wrong attempt puts a
// warning in a chat that handed nothing over.

const at = DateTime.makeUnsafe("2026-12-04T16:32:30Z");
const base = {
  id: TurnItemId.make("item:offer"),
  threadId: ThreadId.make("thread:offer"),
  runId: RunId.make("run:offer"),
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  title: null,
  startedAt: at,
  completedAt: at,
  updatedAt: at,
};
const shell = (input: string, output = "", extra: object = {}) =>
  offerAttempt({
    ...base,
    status: "completed",
    ...extra,
    type: "command_execution",
    input,
    output,
  } as OrchestrationV2TurnItem);
const tool = (toolName: string, input: unknown, output?: unknown, extra: object = {}) =>
  offerAttempt({
    ...base,
    status: "failed",
    ...extra,
    type: "dynamic_tool",
    toolName,
    input,
    output,
  } as OrchestrationV2TurnItem);

const ID = "hof-c357b80b83";
const OFFER = "libraos-engine handoff offer --cloud --goal 'Continue the job' --json";
const pretty = (value: unknown) => JSON.stringify(value, null, 1);
const answer = pretty({ handoff: ID, state: "offered", to: "any" });
const refusal = pretty({ error: "project_required", message: "name the job's repository" });
const block = (text: string) => [{ type: "text", text }];

const accepted = { ids: [ID], refusals: [], missing: 0 };
const refused = (reason: string) => ({ ids: [], refusals: [reason], missing: 0 });
const unknown = { ids: [], refusals: [], missing: 1 };

it.each([
  ["Engine's printed answer", OFFER, answer, accepted],
  ["an answer from Codex's shell", `/bin/bash -lc "cd /w && ${OFFER}"`, answer, accepted],
  ["the id jq kept", `${OFFER} 2>&1 | jq -r .handoff`, `${ID}\n`, accepted],
  ["a new task", "agentd new 'Fix it' --cloud", pretty({ handoff: ID, started: true }), accepted],
  ["a refusal", OFFER, `${refusal}\nerror: no project`, refused("name the job's repository")],
  [
    "a plain refusal",
    `cd /w && ${OFFER}`,
    "error: --goal is required",
    refused("--goal is required"),
  ],
  ["no output", OFFER, "[killed]", unknown],
  ["a dropped connection", OFFER, "error: read tcp: connection reset by peer", unknown],
  [
    "a new task whose worker failed",
    "agentd new 'Fix it'",
    "error: the worker did not start",
    unknown,
  ],
  ["another command's JSON error", `curl -s https://x.test/api; ${OFFER}`, refusal, unknown],
  ["another command's error line", `make build && ${OFFER}`, "error: build failed", unknown],
  ["another task's id in a log", `cat log; ${OFFER}`, `${ID}\nerror: x`, unknown],
  ["a quoted path", `"/opt/my tools/agentd" handoff offer --goal x`, "", unknown],
] as const)("reads a shell hand-off with %s", (_name, input, output, expected) => {
  expect(shell(input, output)).toMatchObject(expected);
});

it("keeps a refusal beside the task another offer of the command made", () => {
  expect(shell(`${OFFER}; ${OFFER}`, `${answer}\n${refusal}\nerror: no project`)).toMatchObject({
    ids: [ID],
    refusals: ["name the job's repository"],
    missing: 0,
  });
});

it.each([
  ["a search for the command", `grep "agentd handoff offer" log`, {}],
  ["a file that mentions it", "cat > a.md <<'EOF'\nagentd handoff offer --goal x\nEOF", {}],
  ["its help", "agentd handoff offer --help", {}],
  ["another command", "agentd handoff show hof-c357b80b83", {}],
  ["a declined command", OFFER, { toolNonExecutionKind: "declined" }],
] as const)("takes %s for no hand-off", (_name, input, extra) => {
  expect(shell(input, "", extra)).toBeUndefined();
});

it("takes a shell without Engine for no hand-off", () => {
  expect(shell(OFFER, "bash: line 1: libraos-engine: command not found")).toBeUndefined();
});

// How each provider's adapter reports Engine's MCP answers.
it.each([
  ["Claude", "mcp__agentd__handoff_offer", "Error: error: over the cap", refused("over the cap")],
  ["Codex", "agentd.handoff_offer", block("error: over the cap"), refused("over the cap")],
  ["OpenCode", "agentd_handoff_offer", "error: over the cap", refused("over the cap")],
  ["Pi", "mcp__agentd__handoff_offer", block("error: over the cap"), refused("over the cap")],
  [
    "Claude's timeout",
    "mcp__agentd__handoff_offer",
    "MCP error -32001: Request timed out",
    unknown,
  ],
  ["Codex's timeout", "agentd.handoff_offer", { error: "timed out awaiting tools/call" }, unknown],
  ["Engine's lost server", "agentd.handoff_offer", block("error: unexpected EOF"), unknown],
  ["no output", "mcp__agentd__handoff_offer", undefined, unknown],
] as const)("reads an offer tool's error from %s", (_name, toolName, output, expected) => {
  expect(tool(toolName, { goal: "x" }, output)).toMatchObject(expected);
});

it("reads an offer through tools_more, which also only loads the tool", () => {
  const call = { call: "handoff_offer", arguments: { goal: "x" } };
  expect(tool("mcp__agentd__tools_more", call, block("error: over the cap"))).toMatchObject(
    refused("over the cap"),
  );
  const local = block(JSON.stringify({ handoff: ID, state: "offered", to: "any" }));
  expect(tool("mcp__agentd__tools_more", call, local, { status: "completed" })).toMatchObject({
    ...accepted,
    card: false,
  });
  expect(tool("mcp__agentd__tools_more", { names: ["handoff_offer"] })).toBeUndefined();
});

it("counts only a Code Mode script's own offer calls", () => {
  const script = (code: string) => tool("exec", { code }, block("done"));
  expect(script(`await tools.mcp__agentd__tools_more({call:"handoff_offer"})`)).toMatchObject(
    unknown,
  );
  expect(script("await tools.mcp__agentd__handoff_offer({goal:'x'})")).toMatchObject(unknown);
  expect(script(`await tools.exec_command({cmd:"rg handoff_offer src"})`)).toBeUndefined();
  expect(script(`await tools.mcp__agentd__tools_more({names:["handoff_offer"]})`)).toBeUndefined();
});

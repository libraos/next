import { checkProgramName, type AgentdCloudGitHubCheck } from "@t3tools/contracts/agentd";
import { MessageId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { makeStreamingTimelineFixture } from "~/test-fixtures";
import {
  autoBudget,
  cloudGitHubProblem,
  cloudJobTool,
  cloudRepositoryMatches,
  budgetMinutes,
  cloudOfferEnded,
  cloudOfferStarted,
  localBudget,
  workerDollarBudgets,
  cloudPlanProblem,
  conversationTaskDraft,
  defaultCloudPlan,
  defaultModelAccess,
  entryCloudRoute,
  entryModelAccess,
  gatewayCloudProblem,
  keyFileProblem,
  refusalLine,
  unavailableCheckOf,
  rememberKeyFiles,
  modelAccessChoices,
  EMPTY_TASK_FIELDS,
  prepareTaskFields,
  repairTaskAccept,
  storedAcceptLength,
  TASK_ACCEPT_STORED_LIMIT,
  TASK_ACCEPT_LIMIT,
  TASK_DRAFT_ACCEPT_BUDGET,
  TASK_DRAFT_PROMPT,
  TASK_TEXT_LIMIT,
  taskDraftReply,
  taskMissingInputs,
  taskStartProblem,
  trimTaskAccept,
  usdAmount,
  workerOfDriver,
} from "./startTask.logic";

it("matches listed repositories on any part of OWNER/REPO, ignoring case", () => {
  const list = {
    repos: [
      { fullName: "Acme/App", private: true },
      { fullName: "acme/docs", private: false },
      { fullName: "octo/acme-site", private: false },
    ],
  };
  expect(cloudRepositoryMatches(list, "")).toEqual(list.repos);
  expect(cloudRepositoryMatches(list, "  ACME/")).toEqual(list.repos.slice(0, 2));
  expect(cloudRepositoryMatches(list, "site").map((repo) => repo.fullName)).toEqual([
    "octo/acme-site",
  ]);
  expect(cloudRepositoryMatches(list, "nothing")).toEqual([]);
});

it("puts the exact OWNER/REPO first, ahead of longer names that contain it", () => {
  const near = Array.from({ length: 100 }, (_, index) => ({
    fullName: `a${String(index).padStart(3, "0")}-octo/site`,
    private: false,
  }));
  const list = { repos: [...near, { fullName: "Octo/Site", private: true }] };
  const matches = cloudRepositoryMatches(list, "octo/SITE");
  expect(matches).toHaveLength(101);
  expect(matches[0]).toEqual({ fullName: "Octo/Site", private: true });
  expect(matches.slice(1)).toEqual(near);
});

it("blocks cloud dispatch until the hosted Engine checks both GitHub steps", () => {
  const unanswered = { data: null, error: null, isPending: true };
  expect(cloudGitHubProblem(false, unanswered)).toBeNull();
  expect(cloudGitHubProblem(true, unanswered)).toBe("checking");
  expect(cloudGitHubProblem(true, { ...unanswered, error: "failed" })).toBe("unavailable");
  const check = (data: AgentdCloudGitHubCheck) =>
    cloudGitHubProblem(true, {
      data,
      error: null,
      isPending: false,
    });
  expect(check({ state: "unsupported" })).toBeNull();
  const ready = { state: "ready", repository: "acme/app", login: "octo" } as const;
  expect(check(ready)).toBeNull();
  expect(cloudGitHubProblem(true, { ...unanswered, data: ready })).toBe("checking");
  for (const state of [
    "not_connected",
    "token_revoked",
    "no_push",
    "not_found",
    "app_not_installed",
  ] as const) {
    expect(check({ state, repository: "acme/app", login: null, installUrl: null })).toBe(state);
  }
});

it("validates the handoff fields before sending the trimmed CLI inputs", () => {
  const fields = {
    ...EMPTY_TASK_FIELDS,
    goal: "  Fix export  ",
    accept: " Keeps sort order \r\n\r\n Does not duplicate rows ",
    check: " pnpm test ",
    budget: " 45m,$3.10 ",
    issue: " libraos/agentd-desktop-next#21 ",
  };
  expect(prepareTaskFields(fields)).toEqual({
    input: {
      goal: "Fix export",
      accept: ["Keeps sort order", "Does not duplicate rows"],
      check: "pnpm test",
      budget: "45m,$3.10",
      issue: "libraos/agentd-desktop-next#21",
    },
    goal: null,
    check: null,
    budget: null,
    accept: null,
    issue: false,
  });
  expect(
    prepareTaskFields({
      ...fields,
      goal: " ",
      check: "--no-check",
      budget: "30m,$0",
      accept: Array.from({ length: 21 }, (_, index) => `Criterion ${index}`).join("\n"),
      issue: "#21",
    }),
  ).toMatchObject({
    goal: "required",
    check: "invalid",
    budget: "invalid",
    accept: "invalid",
    issue: true,
  });
  const noPrices = { dollarBudgets: false };
  expect(prepareTaskFields(fields, noPrices).budget).toBe("no-prices");
  expect(prepareTaskFields({ ...fields, budget: "$2" }, noPrices).budget).toBe("no-prices");
  expect(prepareTaskFields({ ...fields, budget: "45m" }, noPrices).budget).toBeNull();
  expect(prepareTaskFields(fields, { dollarBudgets: true }).budget).toBeNull();
});

// 17 criteria, 1,949 characters, each under the field limits, that agentd refused to store
// whole once its brief pointer and the clipped fields were added (2,051 against 2,000).
const OVERSIZED_CRITERIA = Array.from({ length: 17 }, (_, index) =>
  `Criterion ${String(index + 1).padStart(2, "0")}: the local model benchmark records tokens per second, first-token latency and peak memory for run ${index + 1}`
    .padEnd(114, ".")
    .slice(0, index < 5 ? 113 : 114),
);

it("flags criteria that fit each field but not agentd's handoff body, before Start", () => {
  const fields = {
    ...EMPTY_TASK_FIELDS,
    goal: "Benchmark local models",
    accept: OVERSIZED_CRITERIA.join("\n"),
    check: "pnpm test",
    budget: "60m",
  };
  expect(fields.accept.length).toBe(1949);
  expect(OVERSIZED_CRITERIA.length).toBeLessThanOrEqual(TASK_ACCEPT_LIMIT);
  expect(fields.accept.length).toBeLessThanOrEqual(TASK_TEXT_LIMIT);
  expect(prepareTaskFields(fields).accept).toBe("too-long");
  expect(
    prepareTaskFields({ ...fields, accept: OVERSIZED_CRITERIA.slice(0, 10).join("\n") }).accept,
  ).toBeNull();
  // agentd drops a leading "* " and counts characters, not UTF-16 units.
  expect(storedAcceptLength(["* one", "二"])).toBe("one\n二".length);
});

it("repairs oversized criteria into a draft that fits and keeps every requirement", () => {
  const fields = {
    ...EMPTY_TASK_FIELDS,
    goal: "Benchmark local models",
    accept: OVERSIZED_CRITERIA.join("\n"),
    check: "pnpm test",
    budget: "60m",
  };
  const repaired = repairTaskAccept(fields);
  expect(repaired).not.toBeNull();
  if (repaired === null) return;
  const prepared = prepareTaskFields(repaired);
  expect(prepared.accept).toBeNull();
  expect(prepared.goal).toBeNull();
  expect(storedAcceptLength(prepared.input.accept)).toBeLessThanOrEqual(TASK_ACCEPT_STORED_LIMIT);
  expect(prepared.input.accept).toHaveLength(OVERSIZED_CRITERIA.length);
  prepared.input.accept.forEach((line, index) => {
    const original = OVERSIZED_CRITERIA[index] ?? "";
    expect(original.startsWith(line.split("… (in full: goal item")[0] ?? "")).toBe(true);
    expect(line).toContain(`goal item ${index + 1})`);
    expect(prepared.input.goal).toContain(`\n${index + 1}. ${original}`);
  });
  expect(prepared.input.goal.startsWith("Benchmark local models\n")).toBe(true);
  // The rest of the draft is unchanged, and a draft that fits needs no repair.
  expect({ ...repaired, goal: fields.goal, accept: fields.accept }).toEqual(fields);
  expect(repairTaskAccept(repaired)).toBe(repaired);
});

it("leaves an oversized draft to the person when its goal has no room for the criteria", () => {
  const fields = {
    ...EMPTY_TASK_FIELDS,
    goal: "g".repeat(TASK_TEXT_LIMIT - 1000),
    accept: OVERSIZED_CRITERIA.join("\n"),
    check: "pnpm test",
    budget: "60m",
  };
  expect(repairTaskAccept(fields)).toBeNull();
  expect(prepareTaskFields(fields).accept).toBe("too-long");
});

// libraos/next#450: 20 drafted criteria of 3,415 characters beside a 1.4k goal left no repair.
const ISSUE_450_CRITERIA = Array.from({ length: 20 }, (_, index) =>
  `Criterion ${index + 1}: the start panel keeps the drafted task startable when the chat writes long criteria`
    .padEnd(170, ".")
    .slice(0, index < 4 ? 169 : 170),
);

it("trims oversized criteria in place when the goal has no room for their full text", () => {
  const fields = {
    ...EMPTY_TASK_FIELDS,
    goal: "Fix the multi-part export flow. ".repeat(44).trim(),
    accept: ISSUE_450_CRITERIA.join("\n"),
    check: "pnpm test",
    budget: "60m",
  };
  expect(storedAcceptLength(ISSUE_450_CRITERIA)).toBe(3415);
  expect(fields.goal.length).toBeGreaterThan(1400);
  expect(repairTaskAccept(fields)).toBeNull();
  expect(prepareTaskFields(fields).accept).toBe("too-long");

  const trim = trimTaskAccept(fields);
  expect(trim).not.toBeNull();
  if (trim === null) return;
  const prepared = prepareTaskFields(trim.fields);
  expect(prepared.accept).toBeNull();
  expect(prepared.goal).toBeNull();
  expect(storedAcceptLength(prepared.input.accept)).toBeLessThanOrEqual(TASK_ACCEPT_STORED_LIMIT);
  expect(prepared.input.accept).toHaveLength(ISSUE_450_CRITERIA.length);
  expect(trim.trimmed).toBe(ISSUE_450_CRITERIA.length);
  prepared.input.accept.forEach((line, index) => {
    expect(line.endsWith("…")).toBe(true);
    expect(ISSUE_450_CRITERIA[index]?.startsWith(line.slice(0, -1))).toBe(true);
  });
  // Only the criteria change: the goal and the rest of the draft stay as drafted.
  expect({ ...trim.fields, accept: fields.accept }).toEqual(fields);
  expect(trimTaskAccept(trim.fields)).toEqual({ fields: trim.fields, trimmed: 0 });
});

it("trims only the criteria that must be cut, and counts them", () => {
  const short = ["Keeps the row order", "Preserves empty cells"];
  const long = Array.from({ length: 2 }, (_, index) => `${index}`.padEnd(900, "x"));
  const fields = {
    ...EMPTY_TASK_FIELDS,
    goal: "Fix export",
    accept: [...short, ...long].join("\n"),
  };
  const trim = trimTaskAccept(fields);
  expect(trim?.trimmed).toBe(2);
  const lines = trim?.fields.accept.split("\n") ?? [];
  expect(lines.slice(0, 2)).toEqual(short);
  expect(storedAcceptLength(lines)).toBeLessThanOrEqual(TASK_ACCEPT_STORED_LIMIT);
});

it("asks the chat for criteria that fit what agentd stores whole", () => {
  expect(TASK_DRAFT_ACCEPT_BUDGET).toBeLessThan(TASK_ACCEPT_STORED_LIMIT);
  expect(TASK_DRAFT_PROMPT).toContain(`under ${TASK_DRAFT_ACCEPT_BUDGET} characters in total`);
});

it("fills the form only from a completed reply to this draft request", () => {
  const format = (goal: string) =>
    JSON.stringify({
      goal,
      accept: ["Keeps the row order", "Preserves empty cells"],
      check: "pnpm test",
      worker: "opencode",
      budget: "",
      issue: "",
      size: "feature",
    });
  const fixture = makeStreamingTimelineFixture(`\`\`\`json\n${format("Fix export")}\n\`\`\``);
  const date = DateTime.makeUnsafe("2026-11-18T10:00:00Z");
  const provider = ProviderInstanceId.make("opencode");
  const messageId = MessageId.make("live-user");
  const run = {
    id: fixture.runId,
    threadId: fixture.threadId,
    ordinal: 2,
    providerInstanceId: provider,
    modelSelection: { instanceId: provider, model: "fixture" },
    providerThreadId: null,
    userMessageId: messageId,
    rootNodeId: null,
    activeAttemptId: null,
    status: "running" as const,
    requestedAt: date,
    startedAt: date,
    completedAt: null,
    checkpointId: null,
    contextHandoffId: null,
  };
  const turnItems = fixture.visibleTurnItems.map(({ item }) => item);
  const replies = turnItems.filter((item) => item.type === "assistant_message");
  const oldReply = replies.find((item) => !item.streaming)!;
  const reply = replies.find((item) => item.streaming)!;
  expect(conversationTaskDraft({ runs: [run], turnItems }, messageId)).toEqual({ kind: "waiting" });

  const completed = { ...run, status: "completed" as const, completedAt: date };
  const old = { ...oldReply, text: format("Unrelated task") };
  expect(conversationTaskDraft({ runs: [completed], turnItems: [old] }, messageId)).toEqual({
    kind: "failed",
  });
  expect(
    conversationTaskDraft(
      {
        runs: [completed],
        turnItems: [{ ...reply, streaming: false, status: "completed" }, old],
      },
      messageId,
    ),
  ).toEqual({
    kind: "ready",
    fields: {
      goal: "Fix export",
      accept: "Keeps the row order\nPreserves empty cells",
      check: "pnpm test",
      worker: "opencode",
      budget: "",
      issue: "",
      size: "feature",
    },
  });

  // The reply to the draft prompt, and only that, renders as a task card in the conversation.
  const finished = { ...reply, streaming: false, status: "completed" as const };
  const asked = turnItems.map((item) =>
    item.type === "user_message" && item.runId === reply.runId
      ? { ...item, text: TASK_DRAFT_PROMPT }
      : item,
  );
  expect(taskDraftReply(asked, finished)).toMatchObject({ goal: "Fix export", size: "feature" });
  expect(taskDraftReply(turnItems, finished)).toBeNull();
  expect(taskDraftReply(asked, { ...finished, phase: "commentary" })).toBeNull();
  const noSize = { ...finished, text: format("Fix export").replace(',"size":"feature"', "") };
  expect(taskDraftReply(asked, noSize)).toMatchObject({ size: "" });
  const pi = {
    ...finished,
    text: format("Fix export").replace('"worker":"opencode"', '"worker":"pi"'),
  };
  expect(taskDraftReply(asked, pi)).toMatchObject({ worker: "pi" });
});

it("fills the budget from agentd's estimate, capped by the cloud balance", () => {
  const estimate = { high: 4.98 };
  expect(autoBudget({ estimate, defaultMinutes: null, balanceUsd: null })).toEqual({
    minutes: 60,
    dollars: 5,
  });
  expect(autoBudget({ estimate: { high: 5 }, defaultMinutes: 30, balanceUsd: null })).toEqual({
    minutes: 30,
    dollars: 5,
  });
  expect(autoBudget({ estimate: { high: 7.01 }, defaultMinutes: null, balanceUsd: 3.456 })).toEqual(
    { minutes: 60, dollars: 3.45 },
  );
  expect(autoBudget({ estimate: null, defaultMinutes: null, balanceUsd: null })).toEqual({
    minutes: 60,
    dollars: 5,
  });
  expect(localBudget({ minutes: 60, dollars: 5 }, true)).toBe("60m,$5");
  expect(localBudget({ minutes: 60, dollars: 5 }, null)).toBe("60m,$5");
  expect(localBudget({ minutes: 45, dollars: 2.5 }, false)).toBe("45m");
  // Engine has no Gemini prices: an Antigravity worker's dollar limit is refused at Start.
  expect(workerDollarBudgets("antigravity", true)).toBe(false);
  expect(workerDollarBudgets("claude", true)).toBe(true);
  expect(workerDollarBudgets(null, null)).toBeNull();
  expect(budgetMinutes("45m,$5")).toBe(45);
  expect(budgetMinutes("$5")).toBeNull();
});

it("reads the cloud estimate for the tool Engine will run the job on", () => {
  const job = (
    modelAccess: "libraos" | "byok" | "subscription",
    plan: "claude" | "codex",
    keys: { anthropicKey?: boolean; openaiKey?: boolean } = {},
  ) =>
    cloudJobTool({
      modelAccess,
      plan,
      anthropicKey: keys.anthropicKey ?? false,
      openaiKey: keys.openaiKey ?? false,
    });
  expect(job("subscription", "codex")).toBe("codex");
  expect(job("subscription", "claude")).toBe("claude");
  expect(job("byok", "codex", { openaiKey: true })).toBe("codex");
  expect(job("byok", "claude", { anthropicKey: true, openaiKey: true })).toBe("claude");
  expect(job("byok", "claude")).toBe("claude");
  // Another access's plan is no part of the job.
  expect(job("libraos", "codex", { openaiKey: true })).toBe("claude");
  // On a custom gateway its format says: Codex only for OpenAI's, else Claude Code.
  const onGateway = (gatewayFormat: "openai" | "anthropic" | "both") =>
    cloudJobTool({
      modelAccess: "byok",
      plan: "claude",
      anthropicKey: false,
      openaiKey: false,
      gatewayFormat,
    });
  expect(onGateway("openai")).toBe("codex");
  expect(onGateway("anthropic")).toBe("claude");
  expect(onGateway("both")).toBe("claude");
});

it("writes dollars after US$ as whole dollars or cents", () => {
  expect(usdAmount(5, "en-US")).toBe("5");
  expect(usdAmount(1.5, "en-US")).toBe("1.50");
  expect(usdAmount(0.4321, "en-US")).toBe("0.43");
  expect(usdAmount(1234.5, "de-DE")).toBe("1.234,50");
});

it("defaults model access to LibraOS when signed in or the Gateway is connected", () => {
  expect(defaultModelAccess(true, false)).toBe("libraos");
  expect(defaultModelAccess(false, true)).toBe("libraos");
  expect(defaultModelAccess(false, false)).toBe("byok");
});

it("follows the session's model entry as the cloud task's route", () => {
  const route = (
    route: "subscription" | "plan" | "metered" | "gatewayKey" | null,
    throughLibraos = false,
  ) => entryCloudRoute({ route, throughLibraos });
  expect(route("plan", true)).toBe("libraos");
  expect(route("metered", true)).toBe("libraos");
  expect(route("gatewayKey", true)).toBe("libraos");
  expect(route(null, true)).toBe("libraos");
  expect(route("metered")).toBe("byok");
  expect(route("subscription")).toBe("local");
  expect(route(null)).toBeNull();
  // A custom gateway's entry runs on that gateway, unless its URL is the LibraOS Gateway's own.
  expect(entryCloudRoute({ route: null, throughLibraos: false }, true)).toBe("gateway");
  expect(entryCloudRoute({ route: "gatewayKey", throughLibraos: true }, true)).toBe("libraos");

  // The entry wins over the signed-in default; a subscription login never goes to the cloud.
  expect(entryModelAccess("byok", true, true)).toBe("byok");
  expect(entryModelAccess("libraos", false, false)).toBe("libraos");
  expect(entryModelAccess("local", true, false)).toBe("libraos");
  expect(entryModelAccess("local", false, false)).toBe("byok");
  expect(entryModelAccess(null, false, true)).toBe("libraos");
  expect(entryModelAccess("gateway", true, true)).toBe("gateway");
});

it("refuses a gateway Engine can't take before anything is sent", () => {
  const gateway = (url: string, hasKey = true) => ({ url, hasKey });
  expect(gatewayCloudProblem(gateway("https://openrouter.ai/api/v1"))).toBeNull();
  expect(gatewayCloudProblem(gateway("http://gw.example.com/v1"))).toBe("not-https");
  expect(gatewayCloudProblem(gateway("https://gw.example.com:8443/v1"))).toBe("port");
  expect(gatewayCloudProblem(gateway("https://gw.example.com/v1?key=x"))).toBe("credentials");
  expect(gatewayCloudProblem(gateway("https://10.0.0.5/v1"))).toBe("private");
  expect(gatewayCloudProblem(gateway("https://gw.example.com/v1", false))).toBe("no-key");
  expect(gatewayCloudProblem(null)).toBe("missing");
});

it("names the first problem that stops a Start", () => {
  const ok = {
    cloud: false,
    balanceUsd: null,
    creditProblem: false,
    modelAccess: "libraos" as "libraos" | "byok" | "subscription",
    planProblem: null as "agentd" | "not-set-up" | null,
    signedIn: false,
    gatewayConnected: false,
    worker: "claude" as const,
    hasDirectory: true,
    branch: null,
    gitIdentityMissing: false,
  };
  expect(taskStartProblem(ok)).toBeNull();
  expect(taskStartProblem({ ...ok, gitIdentityMissing: true })).toBe("git-identity");
  expect(taskStartProblem({ ...ok, gitIdentityMissing: true, branch: "not-repo" })).toBe(
    "not-repo",
  );
  expect(taskStartProblem({ ...ok, worker: null })).toBe("worker");
  expect(taskStartProblem({ ...ok, branch: "protected" })).toBeNull();
  expect(taskStartProblem({ ...ok, branch: "detached" })).toBe("detached");
  expect(taskStartProblem({ ...ok, branch: "not-repo" })).toBe("not-repo");
  expect(taskStartProblem({ ...ok, hasDirectory: false })).toBe("no-directory");
  const cloud = { ...ok, cloud: true, signedIn: true, branch: "protected" as const };
  expect(taskStartProblem(cloud)).toBeNull();
  // A cloud worker commits as its own account, not this host's Git identity.
  expect(taskStartProblem({ ...cloud, gitIdentityMissing: true })).toBeNull();
  expect(taskStartProblem({ ...cloud, balanceUsd: 0 })).toBe("balance");
  expect(taskStartProblem({ ...cloud, creditProblem: true })).toBe("balance");
  expect(taskStartProblem({ ...cloud, signedIn: false })).toBe("sign-in");
  expect(taskStartProblem({ ...cloud, signedIn: false, gatewayConnected: true })).toBeNull();
  expect(taskStartProblem({ ...cloud, signedIn: false, modelAccess: "byok" })).toBeNull();
  const subscription = { ...cloud, signedIn: false, modelAccess: "subscription" as const };
  expect(taskStartProblem(subscription)).toBeNull();
  expect(taskStartProblem({ ...subscription, planProblem: "not-set-up" })).toBe("subscription");
  expect(taskStartProblem({ ...cloud, planProblem: "agentd" })).toBeNull();
  const onGateway = { ...cloud, signedIn: false, modelAccess: "byok" as const };
  expect(taskStartProblem({ ...onGateway, gatewayProblem: null })).toBeNull();
  expect(taskStartProblem({ ...onGateway, gatewayProblem: "port" })).toBe("gateway");
  // Locally the gateway is the agent's own business.
  expect(taskStartProblem({ ...ok, gatewayProblem: "port" })).toBeNull();
});

it("lists what a Start still needs, in form order", () => {
  const ready = {
    cloud: false,
    goal: null,
    check: null,
    budgetValid: true,
    worker: "claude" as const,
    hasDirectory: true,
    problem: null,
  };
  expect(taskMissingInputs(ready)).toEqual([]);
  expect(taskMissingInputs({ ...ready, check: "required", worker: null })).toEqual([
    "check",
    "worker",
  ]);
  expect(
    taskMissingInputs({
      ...ready,
      goal: "required",
      check: "invalid",
      worker: null,
      budgetValid: false,
      problem: "not-repo",
    }),
  ).toEqual(["goal", "check", "worker", "budget", "repository"]);
  expect(taskMissingInputs({ ...ready, hasDirectory: false, problem: "no-directory" })).toEqual([
    "directory",
  ]);
  // A detached checkout is a problem line of its own, not an input to fill in.
  expect(taskMissingInputs({ ...ready, problem: "detached" })).toEqual([]);
  expect(taskMissingInputs({ ...ready, problem: "git-identity" })).toEqual(["git-identity"]);
  // Cloud Workers take no local worker, and their check is optional.
  expect(taskMissingInputs({ ...ready, cloud: true, check: "required", worker: null })).toEqual([]);
  expect(taskMissingInputs({ ...ready, cloud: true, check: "invalid" })).toEqual(["check"]);
});

it("reduces agentd's refusal to its first meaningful line", () => {
  expect(refusalLine("task t-1 is not dispatched")).toBe("task t-1 is not dispatched");
  expect(
    refusalLine(
      "\n  error: refusing to dispatch on a protected branch (main)\n\nUsage: agentd handoff dispatch ID\n",
    ),
  ).toBe("refusing to dispatch on a protected branch (main)");
  expect(
    refusalLine("Error:\n---\nError: worker codex is not installed\nhint: run agentd init"),
  ).toBe("worker codex is not installed");
  expect(refusalLine("agentd: error: no such handoff\r\nmore")).toBe("no such handoff");
});

it("reads the check program Engine refused for a local worker, and the one it would probe", () => {
  const message =
    'error: check command "cd app && vp run check:changed": "vp" is not a command on PATH, which the worker inherits (/usr/bin:/bin); add its directory there';
  expect(unavailableCheckOf(new Error(message))).toEqual({
    command: "vp",
    kind: "on-path",
    message,
  });
  expect(unavailableCheckOf('check command "./ci.sh": ./ci.sh is not executable')?.kind).toBe(
    "file",
  );
  expect(unavailableCheckOf("dispatch refused: already has handoff hof-abc123")).toBeNull();
  expect(checkProgramName("cd app && vp run check:changed")).toBe("vp");
  expect(checkProgramName("CI=1 pnpm test")).toBe("pnpm");
  expect(checkProgramName("$HOME/bin/check")).toBe("");
  // Shell syntax is not a program to look up.
  expect(checkProgramName("! true")).toBe("");
  expect(checkProgramName("if true; then true; fi")).toBe("");
});

it("offers each subscription plan only when agentd can run it and has its credential", () => {
  const plan = (
    state: Partial<{ supported: boolean; configured: boolean; valid: boolean | null }>,
  ) => ({
    supported: true,
    configured: true,
    valid: true as boolean | null,
    expiresAbout: null,
    ...state,
  });
  const both = { claude: plan({}), codex: plan({}), setupUnavailable: false };
  // v0.1.13: no subscription jobs at all.
  expect(modelAccessChoices(null).map((choice) => choice.disabled)).toEqual([false, false, true]);
  expect(modelAccessChoices(both).map((choice) => choice.disabled)).toEqual([false, false, false]);
  expect(cloudPlanProblem(null, "claude", false)).toBe("agentd");

  expect(cloudPlanProblem(both, "claude", false)).toBeNull();
  // valid is null when agentd cannot tell without a job (a ChatGPT login before its report).
  expect(cloudPlanProblem({ ...both, codex: plan({ valid: null }) }, "codex", false)).toBeNull();
  const unset = { ...both, claude: plan({ configured: false, valid: null }) };
  expect(cloudPlanProblem(unset, "claude", false)).toBe("not-set-up");
  expect(cloudPlanProblem(unset, "claude", true)).toBeNull();
  expect(cloudPlanProblem({ ...both, claude: plan({ valid: false }) }, "claude", false)).toBe(
    "invalid",
  );
  expect(cloudPlanProblem({ ...unset, setupUnavailable: true }, "claude", false)).toBe("windows");
  // A server that sets plans up does so on Windows too.
  expect(
    cloudPlanProblem({ ...unset, setupUnavailable: true, planSetup: true }, "claude", false),
  ).toBe("not-set-up");
  // An agentd too old for ChatGPT refuses it even with a file chosen.
  const claudeOnly = { ...both, codex: plan({ supported: false, configured: false }) };
  expect(cloudPlanProblem(claudeOnly, "codex", true)).toBe("agentd");

  expect(defaultCloudPlan(both)).toBe("claude");
  expect(defaultCloudPlan(unset)).toBe("codex");
  expect(defaultCloudPlan(claudeOnly)).toBe("claude");
  expect(defaultCloudPlan(null)).toBe("claude");
});

it("blocks a key file under the other provider's field, then one others can read", () => {
  const check = (provider: "anthropic" | "openai" | null, openToOthers = false) => ({
    provider,
    readable: provider !== null,
    openToOthers,
  });
  expect(keyFileProblem("openai", check("anthropic"))).toBe("anthropic-key");
  expect(keyFileProblem("anthropic", check("openai", true))).toBe("openai-key");
  expect(keyFileProblem("openai", check("openai", true))).toBe("open-to-others");
  expect(keyFileProblem("anthropic", check("anthropic"))).toBe(null);
  // An unrecognised key is left to agentd; Start waits for the check and stops on a failed one.
  expect(keyFileProblem("openai", { ...check(null), readable: true })).toBe(null);
  expect(keyFileProblem("openai", check(null))).toBe("unreadable");
  expect(keyFileProblem("openai", null)).toBe("checking");
  expect(keyFileProblem("openai", "failed")).toBe("check-failed");
  // A connection without filesystem read leaves the check to agentd on Start.
  expect(keyFileProblem("openai", "not-permitted")).toBe("unchecked");
});

it("remembers accepted BYOK paths without dropping another environment's", () => {
  const latest = { other: { openai: "/b/openai.key" }, here: { anthropic: "/a/old.key" } };
  expect(rememberKeyFiles(latest, "here", { openaiKeyFile: "/a/openai.key" }, 7)).toEqual({
    other: { openai: "/b/openai.key" },
    here: { anthropic: "/a/old.key", openai: "/a/openai.key", openaiSavedAt: 7 },
  });
});

it("reads an offered cloud task as started once its job is past submitting", () => {
  expect(cloudOfferStarted(null, "hof-aa")).toBe(false);
  expect(cloudOfferStarted([{ id: "hof-aa", cloudState: "submitting" }], "hof-aa")).toBe(false);
  expect(cloudOfferStarted([{ id: "hof-aa", cloudState: null }], "hof-aa")).toBe(false);
  expect(cloudOfferStarted([{ id: "hof-bb", cloudState: "running" }], "hof-aa")).toBe(false);
  expect(cloudOfferStarted([{ id: "hof-aa", cloudState: "queued" }], "hof-aa")).toBe(true);
  expect(cloudOfferStarted([{ id: "hof-aa", cloudState: "completed" }], "hof-aa")).toBe(true);
  for (const ended of ["failed", "failed_verification", "cancelled", "budget_exceeded"]) {
    expect(cloudOfferStarted([{ id: "hof-aa", cloudState: ended }], "hof-aa")).toBe(false);
    expect(cloudOfferEnded([{ id: "hof-aa", cloudState: ended }], "hof-aa")).toBe(true);
  }
  for (const open of ["submitting", "queued", "running"])
    expect(cloudOfferEnded([{ id: "hof-aa", cloudState: open }], "hof-aa")).toBe(false);
});

it("names the Engine worker for each of Next's agents that Engine runs, and none for others", () => {
  expect(workerOfDriver("claudeAgent")).toBe("claude");
  expect(workerOfDriver("codex")).toBe("codex");
  expect(workerOfDriver("opencode")).toBe("opencode");
  expect(workerOfDriver("pi")).toBe("pi");
  expect(workerOfDriver("antigravity")).toBe("antigravity");
  for (const other of ["cursor", "grok", "constructor"]) expect(workerOfDriver(other)).toBeNull();
});

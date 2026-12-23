import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderModel,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  canContinueInCloud,
  cloudModelPlan,
  companyModelsRead,
  drawsLessInCloud,
  ownAccountProvider,
  usesOwnAccount,
} from "./cloudSwitch.logic";

const provider = (
  instanceId: string,
  driver: string,
  models: ReadonlyArray<string>,
  displayName = driver,
): ServerProvider => ({
  instanceId: ProviderInstanceId.make(instanceId),
  driver: ProviderDriverKind.make(driver),
  displayName,
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-01-01T00:00:00.000Z",
  models: models.map((slug): ServerProviderModel => ({
    slug,
    name: slug,
    isCustom: false,
    capabilities: null,
  })),
  slashCommands: [],
  skills: [],
});

const HERE = [
  provider("libraosClaude", "claudeAgent", ["claude-opus-5-6", "anthropic/claude-opus-5-6"]),
  provider("libraosCodex", "codex", ["openai/gpt-5.4"]),
  provider("libraosPi", "pi", ["libraos/qwen/qwen3-coder", "libraos/anthropic/claude-opus-5-6"]),
  provider("libraosOpencode", "opencode", [
    "libraos/openai/gpt-5.4",
    "libraos/google/gemini-3-pro",
  ]),
  provider("claudeAgent", "claudeAgent", ["claude-opus-5-6"]),
  provider("codex", "codex", ["gpt-5.4"]),
];
// A company gateway that keeps each maker's models in that maker's own agent.
const MODEL_AGENTS = {
  "claude-opus-5-6": ["claude"],
  "gpt-5.4": ["codex"],
  "gemini-3-pro": ["antigravity"],
  "qwen3-coder": ["codex", "opencode", "pi"],
} as const;
const THERE = [
  provider("gw-workspace-pi", "pi", ["gw_workspace/qwen3-coder"], "Pi · Acme"),
  provider("gw-workspace-opencode", "opencode", ["gw_workspace/qwen3-coder"], "opencode · Acme"),
  provider("gw-workspace-codex", "codex", ["gpt-5.4", "qwen3-coder"], "Codex · Acme"),
  provider("gw-workspace-claude", "claudeAgent", ["claude-opus-5-6"], "Claude Code · Acme"),
  provider("gw-workspace-antigravity", "antigravity", ["gemini-3-pro"], "Antigravity · Acme"),
  provider("claudeAgent", "claudeAgent", ["claude-opus-5-6"]),
  provider("codex", "codex", ["gpt-5.4"]),
];

const plan = (
  instanceId: string,
  model: string,
  models: "company" | "own" = "company",
  there = THERE,
) => {
  const found = cloudModelPlan({
    selection: { instanceId: ProviderInstanceId.make(instanceId), model },
    here: HERE.find((each) => each.instanceId === instanceId),
    there,
    models,
    modelAgents: MODEL_AGENTS,
  });
  return found.kind === "same"
    ? [found.choice.selection.instanceId, found.choice.selection.model, found.agent]
    : found.choices.map(({ selection }) => `${selection.instanceId}:${selection.model}`);
};

describe("cloudModelPlan", () => {
  it.each([
    ["libraosClaude", "claude-opus-5-6", "gw-workspace-claude", "claude-opus-5-6"],
    ["libraosClaude", "anthropic/claude-opus-5-6", "gw-workspace-claude", "claude-opus-5-6"],
    ["libraosCodex", "openai/gpt-5.4", "gw-workspace-codex", "gpt-5.4"],
    ["libraosPi", "libraos/qwen/qwen3-coder", "gw-workspace-pi", "gw_workspace/qwen3-coder"],
    ["claudeAgent", "claude-opus-5-6", "gw-workspace-claude", "claude-opus-5-6"],
  ])("keeps %s on %s in the same agent", (here, model, there, slug) => {
    expect(plan(here, model)).toEqual([there, slug, null]);
  });

  it.each([
    ["libraosPi", "libraos/anthropic/claude-opus-5-6", "gw-workspace-claude", "Claude Code"],
    ["libraosOpencode", "libraos/openai/gpt-5.4", "gw-workspace-codex", "Codex"],
    ["libraosOpencode", "libraos/google/gemini-3-pro", "gw-workspace-antigravity", "Antigravity"],
  ])("moves %s on %s to the model's own agent, and names it", (here, model, there, agent) => {
    const [instanceId, , named] = plan(here, model);
    expect([instanceId, named]).toEqual([there, agent]);
  });

  it("goes by the gateway's list of agents, also when an agent still lists the model", () => {
    const stale = [provider("gw-workspace-pi", "pi", ["gw_workspace/claude-opus-5-6"]), ...THERE];
    expect(plan("libraosPi", "libraos/anthropic/claude-opus-5-6", "company", stale)[0]).toBe(
      "gw-workspace-claude",
    );
  });

  it("offers the gateway's models, the chat's own agent first, when it lacks the model", () => {
    expect(plan("libraosCodex", "openai/gpt-9")).toEqual([
      "gw-workspace-codex:gpt-5.4",
      "gw-workspace-codex:qwen3-coder",
      "gw-workspace-claude:claude-opus-5-6",
      "gw-workspace-antigravity:gemini-3-pro",
    ]);
  });

  it("never crosses between the person's account and the company's", () => {
    expect(plan("claudeAgent", "claude-opus-5-6", "own")).toEqual([
      "claudeAgent",
      "claude-opus-5-6",
      null,
    ]);
    expect(plan("codex", "gpt-9", "own")).toEqual(["codex:gpt-5.4"]);
    const noGateway = THERE.filter((each) => !each.instanceId.startsWith("gw-"));
    expect(plan("claudeAgent", "claude-opus-5-6", "company", noGateway)).toEqual([]);
  });
});

it("tells the person's own account from a gateway's agent", () => {
  const on = (instanceId: string) =>
    usesOwnAccount({ instanceId: ProviderInstanceId.make(instanceId), model: "m" }, HERE);
  expect([on("claudeAgent"), on("codex"), on("libraosClaude"), on("libraosPi")]).toEqual([
    true,
    true,
    false,
    false,
  ]);
  expect(ownAccountProvider("claudeAgent", THERE)?.instanceId).toBe("claudeAgent");
  expect(ownAccountProvider("cursor", THERE)).toBeUndefined();
});

it("says Cloud draws less only for Claude, GPT and Gemini models", () => {
  const less = (model: string) =>
    drawsLessInCloud({ instanceId: ProviderInstanceId.make("libraosPi"), model });
  expect(["claude-opus-5-6", "openai/gpt-5.4", "libraos/google/gemini-3-pro"].every(less)).toBe(
    true,
  );
  expect(["libraos/qwen/qwen3-coder", "deepseek/deepseek-v4"].some(less)).toBe(false);
});

it("waits for every agent of the gateway before a model counts as missing", () => {
  expect(companyModelsRead(THERE)).toBe(true);
  expect(companyModelsRead([...THERE, provider("gw-workspace-x", "pi", [])])).toBe(true);
  expect(companyModelsRead([provider("gw-workspace-pi", "pi", []), ...THERE])).toBe(false);
  expect(companyModelsRead([])).toBe(false);
});

describe("canContinueInCloud", () => {
  const HERE_ID = EnvironmentId.make("here");
  const id = ThreadId.make("chat");
  const company = {
    state: "here",
    account: "a",
    limits: { perDay: 1, perMonth: 1 },
    origin: null,
    problem: null,
  } as const;
  const shell = {
    id,
    archivedAt: null,
    lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
    handoff: null,
    linkOrigin: null,
  };
  const chat = {
    engine: HERE_ID,
    threadRef: { environmentId: HERE_ID, threadId: id },
    company,
    canMove: true,
    shell,
  };
  const departed = {
    state: "departed",
    handoffId: "h",
    environmentId: EnvironmentId.make("cloud"),
    label: "Cloud",
    threadId: id,
  } as const;

  it.each([
    ["a chat here of a company account", {}],
    [
      "one whose company gateway is still being set up",
      { company: { ...company, state: "pending" } },
    ],
    [
      "one whose account LibraOS hasn't told of yet",
      { company: { state: "unread", account: "a" } },
    ],
    [
      "one whose last move failed",
      { shell: { ...shell, handoff: { ...departed, state: "failed", lastError: "e" } } },
    ],
  ] as const)("offers it on %s", (_what, change) => {
    expect(canContinueInCloud({ ...chat, ...change })).toBe(true);
  });

  it.each([
    ["another account", { company: { state: "none", account: "b" } }],
    ["nobody signed in", { company: { state: "none", account: null } }],
    [
      "a chat on Cloud or another machine",
      { threadRef: { environmentId: EnvironmentId.make("cloud"), threadId: id } },
    ],
    ["a chat that has moved", { shell: { ...shell, handoff: departed } }],
    ["an archived chat", { shell: { ...shell, archivedAt: "2026-01-01T00:00:00.000Z" } }],
    [
      "a subagent's thread",
      { shell: { ...shell, lineage: { ...shell.lineage, relationshipToParent: "subagent" } } },
    ],
    ["a computer whose policy has no links", { canMove: false }],
  ] as const)("doesn't offer it for %s", (_what, change) => {
    expect(canContinueInCloud({ ...chat, ...change })).toBe(false);
  });
});

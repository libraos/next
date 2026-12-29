import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider, ServerProviderModel } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import {
  accountLabel,
  agreedModel,
  canContinueInCloud,
  cloudModelName,
  cloudModelPlan,
  companyModelsRead,
  drawsLessInCloud,
  ownAccountProvider,
  ownAccountThere,
  usesOwnAccount,
} from "./cloudSwitch.logic";
import { companyDefaultModel, modelThere } from "./companyModel.logic";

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

  it("takes a model of the same id in any agent before another maker's of the same name", () => {
    const pi = provider("gw-workspace-pi", "pi", ["gw_workspace/other/model-v1"], "Pi · Acme");
    const opencode = provider(
      "gw-workspace-opencode",
      "opencode",
      ["gw_workspace/acme/model-v1"],
      "opencode · Acme",
    );
    expect(plan("libraosPi", "libraos/acme/model-v1", "company", [pi, opencode])).toEqual([
      "gw-workspace-opencode",
      "gw_workspace/acme/model-v1",
      "opencode",
    ]);
    // Only another maker has one of that name: asked, and shown with the maker.
    expect(plan("libraosPi", "libraos/acme/model-v1", "company", [pi])).toEqual([
      "gw-workspace-pi:gw_workspace/other/model-v1",
    ]);
    // Several could be meant by a name without a maker.
    const both = [pi, opencode];
    const asked = cloudModelPlan({
      selection: { instanceId: ProviderInstanceId.make("libraosPi"), model: "libraos/model-v1" },
      here: HERE[2],
      there: both,
      models: "company",
      modelAgents: undefined,
    });
    expect(asked.kind === "missing" && asked.choices.map(({ name }) => name)).toEqual([
      "other/model-v1",
      "acme/model-v1",
    ]);
  });

  it("moves a new chat's gateway model to the agent the gateway serves it in now (core#2182)", () => {
    const codex = provider("gw-workspace-codex", "codex", ["claude-opus-5-6", "gpt-5.4"]);
    const claude = provider("gw-workspace-claude", "claudeAgent", ["claude-opus-5-6"]);
    const goesTo = (model: string) =>
      modelThere({ instanceId: codex.instanceId, model }, codex, {
        providers: [codex, claude],
        modelAgents: MODEL_AGENTS,
        company: true,
      });
    // Codex still lists Opus from before the gateway gave it to Claude Code only.
    expect(goesTo("claude-opus-5-6")).toMatchObject({
      to: { instanceId: claude.instanceId, model: "claude-opus-5-6" },
    });
    expect(goesTo("gpt-5.4")).toMatchObject({ to: { instanceId: codex.instanceId } });
  });

  it("refuses a model the gateway doesn't serve to its agent, also before that lists any (core#2182)", () => {
    const codex = provider("gw-workspace-codex", "codex", []);
    const claude = provider("gw-workspace-claude", "claudeAgent", ["claude-opus-5-6"]);
    const goesTo = (model: string, providers: ReadonlyArray<ServerProvider>) =>
      modelThere({ instanceId: codex.instanceId, model }, codex, {
        providers,
        modelAgents: MODEL_AGENTS,
        company: true,
      });
    expect(goesTo("claude-opus-5-6", [codex])).toHaveProperty("missing");
    expect(goesTo("claude-opus-5-6", [codex, claude])).toMatchObject({
      to: { instanceId: claude.instanceId },
    });
    // One it does serve there stays while the list is still empty.
    expect(goesTo("gpt-5.4", [codex, claude])).toMatchObject({
      to: { instanceId: codex.instanceId, model: "gpt-5.4" },
    });
  });

  it("starts a new chat with the last used model in the agent that has it now, not in one that loads (core#2182)", () => {
    const loading = {
      ...provider("gw-workspace-codex", "codex", []),
      availability: "unavailable" as const,
    };
    const claude = provider("gw-workspace-claude", "claudeAgent", ["claude-opus-5-6"]);
    const pi = provider("gw-workspace-pi", "pi", ["gw_workspace/qwen3-coder"]);
    const startsWith = (model: string) =>
      companyDefaultModel(
        { providers: [loading, claude, pi], modelAgents: MODEL_AGENTS, company: true },
        { project: null, lastUsed: { instanceId: loading.instanceId, model } },
        () => loading,
      );
    expect(startsWith("claude-opus-5-6")).toMatchObject({ instanceId: claude.instanceId });
    // Served by the loading agent too, or by none that is ready: it stays until that has loaded.
    expect(startsWith("qwen3-coder")).toMatchObject({ instanceId: loading.instanceId });
    expect(startsWith("gemini-3-pro")).toMatchObject({
      instanceId: loading.instanceId,
      model: "gemini-3-pro",
    });
  });

  it("names a model listed by its id only, and one that is in no list any more", () => {
    const [choice] = [provider("gw-workspace-pi", "pi", ["gw_workspace/gemini-3.8-flash"])].map(
      (pi) =>
        cloudModelPlan({
          selection: {
            instanceId: ProviderInstanceId.make("gone"),
            model: "libraos/gemini-3.8-flash",
          },
          here: undefined,
          there: [pi],
          models: "company",
          modelAgents: undefined,
        }),
    );
    expect(choice).toMatchObject({ kind: "same", choice: { name: "Gemini 3.8 Flash" } });
    expect(
      ["libraos/anthropic/claude-opus-5-6", "libraos/qwen/qwen3-coder", "Haiku 5.5"].map(
        cloudModelName,
      ),
    ).toEqual(["Claude Opus 5.6", "qwen3-coder", "Haiku 5.5"]);
  });

  it("keeps the effort the chat showed, where the gateway would start the model at another", () => {
    const thinking = (id: string, starts: string, levels: ReadonlyArray<string>) => ({
      optionDescriptors: [
        {
          id,
          label: "Reasoning",
          type: "select" as const,
          options: levels.map((level) => ({
            id: level,
            label: level,
            ...(level === starts ? { isDefault: true } : {}),
          })),
        },
      ],
    });
    const listing = (instanceId: string, driver: string, model: ServerProviderModel) => ({
      ...provider(instanceId, driver, []),
      models: [model],
    });
    const gpt = (slug: string, capabilities: ServerProviderModel["capabilities"]) => ({
      slug,
      name: slug,
      isCustom: false,
      capabilities,
    });
    const options = (
      driver: string,
      there: ServerProviderModel["capabilities"],
      chosen?: string,
    ) => {
      const found = cloudModelPlan({
        selection: {
          instanceId: ProviderInstanceId.make("libraosCodex"),
          model: "gpt-5.4",
          ...(chosen ? { options: [{ id: "reasoningEffort", value: chosen }] } : {}),
        },
        here: listing(
          "libraosCodex",
          "codex",
          gpt("gpt-5.4", thinking("reasoningEffort", "low", ["low", "high", "xhigh"])),
        ),
        there: [listing("gw-workspace-codex", driver, gpt("gpt-5.4", there))],
        models: "company",
        modelAgents: undefined,
      });
      return found.kind === "same" ? found.choice.selection.options : "missing";
    };
    const codex = thinking("reasoningEffort", "medium", ["low", "medium", "high"]);
    expect(options("codex", codex)).toEqual([{ id: "reasoningEffort", value: "low" }]);
    expect(options("codex", codex, "high")).toEqual([{ id: "reasoningEffort", value: "high" }]);
    // Another agent has its own name for it.
    expect(options("pi", thinking("thinkingLevel", "medium", ["low", "medium"]))).toEqual([
      { id: "thinkingLevel", value: "low" },
    ]);
    // One it doesn't offer, or a model that says nothing of effort, starts as it does there.
    expect(options("codex", codex, "xhigh")).toEqual([{ id: "reasoningEffort", value: "medium" }]);
    expect(options("codex", null)).toBeUndefined();
  });

  it("goes on with a picked model only while it is still offered", () => {
    const missing = (there: ReadonlyArray<ServerProvider>) =>
      cloudModelPlan({
        selection: { instanceId: ProviderInstanceId.make("libraosClaude"), model: "claude-gone-9" },
        here: HERE[0],
        there,
        models: "company",
        modelAgents: MODEL_AGENTS,
      });
    const picked = {
      instanceId: ProviderInstanceId.make("gw-workspace-claude"),
      model: "claude-opus-5-6",
    };
    const known = { agent: null, picked };
    expect(agreedModel(missing(THERE), known)).toMatchObject(picked);
    expect(agreedModel(missing(THERE), { agent: null, picked: null })).toBeNull();
    const without = (change: Partial<ServerProvider>) =>
      THERE.map((each) =>
        each.instanceId === "gw-workspace-claude" ? { ...each, ...change } : each,
      );
    expect(agreedModel(missing(without({ models: [] })), known)).toBeNull();
    expect(agreedModel(missing(without({ availability: "unavailable" })), known)).toBeNull();
    expect(agreedModel(missing(without({ enabled: false })), known)).toBeNull();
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

const account = (email?: string, more: Partial<ServerProvider["auth"]> = {}) => ({
  status: "authenticated" as const,
  ...(email === undefined ? {} : { email }),
  ...more,
});

it("tells which account a workspace is signed in to, and doesn't take an endpoint for one", () => {
  const here = account("Me@example.test");
  expect(ownAccountThere(here, account("me@example.test"))).toBe("same");
  expect(ownAccountThere(here, account("other@example.test"))).toBe("other");
  expect(ownAccountThere(here, account(undefined, { type: "apiKey" }))).toBe("unclear");
  expect(ownAccountThere(undefined, account("other@example.test"))).toBe("unclear");
  expect(ownAccountThere(account(), account())).toBe("same");
  expect(ownAccountThere(account(undefined, { type: "max" }), account())).toBe("unclear");
  expect(ownAccountThere(here, { status: "unauthenticated" })).toBe("signedOut");
  // One email, a plan of its own and a team's.
  const plus = account("me@example.test", { workspaceId: "plus", label: "ChatGPT Plus" });
  const team = account("me@example.test", { workspaceId: "team", label: "ChatGPT Team" });
  expect(ownAccountThere(plus, team)).toBe("other");
  expect(accountLabel(team)).toBe("me@example.test · ChatGPT Team");

  const endpoint = {
    ...provider("claudeAgent", "claudeAgent", ["claude-opus-5-6"]),
    auth: account(undefined, { type: "customEndpoint", endpoint: "https://example.test" }),
  };
  const selection = { instanceId: endpoint.instanceId, model: "claude-opus-5-6" };
  expect(usesOwnAccount(selection, [endpoint])).toBe(false);
  expect(ownAccountProvider("claudeAgent", [endpoint])).toBeUndefined();
});

it("takes the own account's models from the one agent signed in to it", () => {
  const second = provider("second-profile", "codex", ["gpt-5.4"]);
  const first = provider("codex", "codex", ["gpt-5.4"]);
  expect(ownAccountProvider("codex", [second, first])).toBe(first);
  expect(plan("codex", "gpt-5.4", "own", [second, first])[0]).toBe("codex");
  const mine = { ...second, auth: account("me@example.test") };
  const theirs = { ...first, auth: account("other@example.test") };
  expect(ownAccountProvider("codex", [theirs, mine], account("me@example.test"))).toBe(mine);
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

  it("offers it where the person's own gateway stands only while LibraOS models are off here (cloud#1043)", () => {
    const ownChoice = {
      ...chat,
      company: { state: "none", account: "a", ownChoice: true },
    } as const;
    expect(canContinueInCloud(ownChoice)).toBe(false);
    expect(canContinueInCloud({ ...ownChoice, modelsOff: true })).toBe(true);
    const elsewhere = { ...chat, company: { state: "none", account: "a" } } as const;
    expect(canContinueInCloud({ ...elsewhere, modelsOff: true })).toBe(false);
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

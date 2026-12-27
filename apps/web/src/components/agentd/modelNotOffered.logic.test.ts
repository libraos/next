import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import { deriveProviderInstanceEntries } from "../../providerInstances";
import { modelNotOffered, refusedModelRun } from "./modelNotOffered.logic";

const GPT_IN_PI = "libraos/openai/gpt-6.3-astra";
const agent = (
  instanceId: string,
  driver: string,
  displayName: string,
  snapshot: Partial<ServerProvider> = {},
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
  models: [
    { slug: "libraos/qwen/qwen3-coder", name: "Qwen3 Coder", isCustom: true, capabilities: null },
  ],
  slashCommands: [],
  skills: [],
  ...snapshot,
});
const pi = (snapshot?: Partial<ServerProvider>) =>
  agent("libraosPi", "pi", "Pi · LibraOS", snapshot);
const gone = (
  provider: ServerProvider,
  model: string,
  refusedRun: ReturnType<typeof refusedModelRun> = null,
) =>
  modelNotOffered({
    settings: DEFAULT_UNIFIED_SETTINGS,
    entry: deriveProviderInstanceEntries([provider])[0],
    model,
    refusedRun,
  });

describe("a chat's model its agent doesn't run any more (core#2205)", () => {
  it.each([
    [pi(), GPT_IN_PI, "GPT-6.3 Astra", "Pi"],
    [pi(), "libraos/anthropic/claude-opus-5-6", "Claude Opus 5.6", "Pi"],
    [
      agent("libraosOpencode", "opencode", "OpenCode · LibraOS"),
      GPT_IN_PI,
      "GPT-6.3 Astra",
      "OpenCode",
    ],
    [
      agent("libraosClaude", "claudeAgent", "Claude Code · LibraOS"),
      "openai/gpt-6.3-astra",
      "GPT-6.3 Astra",
      "Claude Code",
    ],
    // Codex on a gateway has no account of its own to name.
    [
      agent("libraosCodex", "codex", "Codex · LibraOS", { auth: { status: "unknown" } }),
      "anthropic/claude-opus-5-6",
      "Claude Opus 5.6",
      "Codex",
    ],
  ])("is named with its agent once the list was read", (provider, model, name, agentName) => {
    expect(gone(provider, model)).toEqual({ model: name, agent: agentName, certain: true });
  });

  it("is nothing while the agent still lists it", () => {
    expect(gone(pi(), "libraos/qwen/qwen3-coder")).toBeNull();
  });

  it.each([
    ["not checked yet", { status: "warning", installed: false, auth: { status: "unknown" } }],
    ["failed after a good check", { status: "error", modelsRetained: true }],
    ["ready, though Pi could not list its models", { auth: { status: "unknown" } }],
    ["known to lack some", { modelsIncomplete: true }],
  ] satisfies ReadonlyArray<readonly [string, Partial<ServerProvider>]>)(
    "is nothing while the list is %s",
    (_, snapshot) => expect(gone(pi(snapshot), GPT_IN_PI)).toBeNull(),
  );

  it("is nothing on the person's own keys, whose list isn't a plan's", () => {
    expect(gone(agent("pi", "pi", "Pi"), "openai/gpt-6.3-astra")).toBeNull();
  });

  it("is said, but not for certain, after the server refused the run for it", () => {
    const run = (model: string) =>
      [
        {
          status: "failed",
          ordinal: 1,
          modelSelection: { instanceId: ProviderInstanceId.make("libraosPi"), model },
        },
      ] as unknown as ReadonlyArray<OrchestrationV2Run>;
    const unread = pi({ auth: { status: "unknown" } });
    for (const code of ["model_not_offered", "agent_not_allowed"])
      expect(gone(unread, GPT_IN_PI, refusedModelRun(code, run(GPT_IN_PI)))).toEqual({
        model: "GPT-6.3 Astra",
        agent: "Pi",
        certain: false,
      });
    // Another model picked since, and any other failure.
    const other = refusedModelRun("model_not_offered", run("libraos/openai/gpt-5.5"));
    expect(gone(unread, GPT_IN_PI, other)).toBeNull();
    expect(refusedModelRun("rate_limited", run(GPT_IN_PI))).toBeNull();
  });
});

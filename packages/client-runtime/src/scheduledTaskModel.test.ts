import { describe, expect, it } from "@effect/vitest";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { ANTIGRAVITY_DEFAULT_MODEL } from "@t3tools/contracts/model";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerConfig } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { replaceHiddenModel } from "@t3tools/shared/listedModels";

import { scheduledTaskDefaultModel } from "./scheduledTaskModel.ts";

const codex = ProviderInstanceId.make("codex");
const claude = ProviderInstanceId.make("claudeAgent");
const projectId = ProjectId.make("project");

const provider = (instanceId: ProviderInstanceId, models: ReadonlyArray<object>, extra = {}) => ({
  instanceId,
  driver: instanceId === codex ? "codex" : "claudeAgent",
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
  models: models.map((model) => ({ isCustom: false, capabilities: null, ...model })),
  ...extra,
});

describe("scheduledTaskDefaultModel", () => {
  const projectSelection = { instanceId: codex, model: "project-model" };
  const config = {
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      defaultModelSelection: { instanceId: codex, model: "environment-model" },
    },
    providers: [
      provider(codex, [
        { slug: "environment-model", name: "Environment" },
        { slug: "project-model", name: "Project" },
      ]),
    ],
  } as unknown as ServerConfig;

  it("prefers the project's configured model", () => {
    expect(
      scheduledTaskDefaultModel(config, { id: projectId, defaultModelSelection: projectSelection }),
    ).toEqual(projectSelection);
    const overridden = {
      ...config,
      settings: {
        ...config.settings,
        projectSettingsOverrides: { [projectId]: { defaultModelSelection: projectSelection } },
      },
    };
    expect(scheduledTaskDefaultModel(overridden, { id: projectId })).toEqual(projectSelection);
  });

  it("keeps a default model saved as the alias of the provider's default", () => {
    const antigravity = ProviderInstanceId.make("antigravity");
    const saved = { instanceId: antigravity, model: ANTIGRAVITY_DEFAULT_MODEL };
    const withAlias = {
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        defaultModelSelection: saved,
        providerInstances: { [antigravity]: { driver: "antigravity", enabled: true } },
      },
      providers: [
        {
          ...provider(antigravity, [
            { slug: "gemini-4-carbon", isDefault: true, aliases: [ANTIGRAVITY_DEFAULT_MODEL] },
          ]),
          driver: "antigravity",
        },
      ],
    } as unknown as ServerConfig;
    expect(scheduledTaskDefaultModel(withAlias, null)).toEqual(saved);
  });

  // Clients drifted on these: Nitro kept a signed-out default, web offered hidden models.
  it("skips defaults and models a new task could not run or the picker hides", () => {
    const drifted = {
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        defaultModelSelection: { instanceId: claude, model: "opus" },
        providerModelPreferences: { [codex]: { hiddenModels: ["hidden"], modelOrder: [] } },
      },
      providers: [
        provider(claude, [{ slug: "opus" }], { auth: { status: "unauthenticated" } }),
        provider(codex, [
          { slug: "legacy", isLegacy: true },
          { slug: "hidden", isDefault: true },
          { slug: "listed" },
        ]),
      ],
    } as unknown as ServerConfig;
    expect(scheduledTaskDefaultModel(drifted, null)).toEqual({
      instanceId: codex,
      model: "listed",
    });
  });

  it("starts on a workspace's own gateway, not on an agent nobody set up (core#2263)", () => {
    const openCode = provider(
      ProviderInstanceId.make("opencode"),
      [{ slug: "opencode/big-pickle", isDefault: true }],
      { driver: "opencode", auth: { status: "authenticated", anonymous: true } },
    );
    const gateway = ProviderInstanceId.make("gw-workspace-claude");
    const workspace = {
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances: { [gateway]: { driver: "claudeAgent" } },
      },
      providers: [openCode, provider(gateway, [{ slug: "opus" }])],
    } as unknown as ServerConfig;
    expect(scheduledTaskDefaultModel(workspace, null)).toEqual({
      instanceId: gateway,
      model: "opus",
    });
  });

  // What a workflow step or a scheduled task sends would leave for opencode.ai unasked.
  it("never replaces a hidden default with OpenCode's public models (core#2263)", () => {
    const openCode = ProviderInstanceId.make("opencode");
    const mine = { instanceId: openCode, model: "ollama/qwen" };
    const source = (hiddenModels: ReadonlyArray<string>, others: ReadonlyArray<object> = []) =>
      ({
        settings: {
          ...DEFAULT_SERVER_SETTINGS,
          defaultModelSelection: mine,
          providerModelPreferences: { [openCode]: { hiddenModels, modelOrder: [] } },
        },
        providers: [
          provider(
            openCode,
            [
              { slug: "opencode/big-pickle", isDefault: true },
              { slug: "opencode-go/glm-5.3", isCustom: true },
              { slug: "ollama/qwen" },
            ],
            { driver: "opencode" },
          ),
          ...others,
        ],
      }) as unknown as ServerConfig;
    const hidden = source(["ollama/qwen"]);
    expect(replaceHiddenModel(hidden, null, mine)).toBeNull();
    expect(scheduledTaskDefaultModel(hidden, null)).toBeNull();
    const withClaude = source(["ollama/qwen"], [provider(claude, [{ slug: "opus" }])]);
    const opus = { instanceId: claude, model: "opus" };
    expect(replaceHiddenModel(withClaude, null, mine)).toEqual(opus);
    expect(scheduledTaskDefaultModel(withClaude, null)).toEqual(opus);
    // One the person chose stands.
    const picked = { instanceId: openCode, model: "opencode/big-pickle" };
    expect(replaceHiddenModel(source([]), null, picked)).toEqual(picked);
  });

  it("skips a saved default the user hid, unless it is a custom model", () => {
    const withSavedDefault = (isCustom: boolean) =>
      ({
        settings: {
          ...DEFAULT_SERVER_SETTINGS,
          defaultModelSelection: { instanceId: codex, model: "hidden" },
          providerModelPreferences: { [codex]: { hiddenModels: ["hidden"], modelOrder: [] } },
        },
        providers: [
          provider(claude, [{ slug: "other-provider", isDefault: true }]),
          provider(codex, [
            { slug: "hidden", isCustom },
            { slug: "listed", isDefault: true },
          ]),
        ],
      }) as unknown as ServerConfig;
    expect(scheduledTaskDefaultModel(withSavedDefault(true), null)?.model).toBe("hidden");
    expect(scheduledTaskDefaultModel(withSavedDefault(false), null)?.model).toBe("listed");
  });
});

import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerConfig } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import { buildModelOptions, groupByProvider } from "./modelOptions.ts";

const makeConfig = (hiddenModels: ReadonlyArray<string>) =>
  ({
    providers: [
      {
        instanceId: "codex",
        driver: "codex",
        displayName: "Codex",
        enabled: true,
        installed: true,
        auth: { status: "authenticated" },
        models: ["a", "b", "c"].map((slug) => ({ slug, name: slug, isCustom: false })),
      },
    ],
    settings: {
      providerInstances: {},
      projectSettingsOverrides: {},
      providerModelPreferences: { codex: { hiddenModels, modelOrder: [] } },
    },
  }) as unknown as ServerConfig;

const select = (model: string) => ({ instanceId: "codex", model }) as ModelSelection;
const keys = (options: ReturnType<typeof buildModelOptions>) => options.map((o) => o.key);

describe("buildModelOptions", () => {
  it("reuses one list across visible selections", () => {
    const config = makeConfig(["c"]);
    const first = buildModelOptions(config, select("a"), null);
    expect(buildModelOptions(config, select("b"), null)).toBe(first);
    expect(keys(first)).toEqual(["codex:a", "codex:b"]);
  });

  it("keeps a selected hidden model listed", () => {
    const config = makeConfig(["c"]);
    buildModelOptions(config, select("a"), null);
    expect(keys(buildModelOptions(config, select("c"), null))).toEqual([
      "codex:a",
      "codex:b",
      "codex:c",
    ]);
    expect(keys(buildModelOptions(config, select("b"), null))).toEqual(["codex:a", "codex:b"]);
  });

  it("offers a workspace's gateway agents, not ones nobody set up (core#2263)", () => {
    const agent = (instanceId: string, driver: string, slug: string, auth: object) => ({
      instanceId,
      driver,
      enabled: true,
      installed: true,
      auth,
      models: [{ slug, name: slug, isCustom: false, capabilities: null }],
    });
    const openCode = agent("opencode", "opencode", "opencode/big-pickle", {
      status: "authenticated",
      anonymous: true,
    });
    const claude = agent("claudeAgent", "claudeAgent", "opus", { status: "authenticated" });
    const gateway = agent("gw-workspace-claude", "claudeAgent", "haiku", { status: "unknown" });
    const listed = (
      providers: ReadonlyArray<object>,
      current: ModelSelection | null = null,
      openCodeSettings?: object,
    ) => {
      const config = {
        providers,
        settings: {
          projectSettingsOverrides: {},
          providerModelPreferences: {},
          providerInstances: {
            "gw-workspace-claude": { driver: "claudeAgent" },
            ...(openCodeSettings ? { opencode: openCodeSettings } : {}),
          },
        },
      } as unknown as ServerConfig;
      return buildModelOptions(config, current, null).map((option) => option.providerKey);
    };
    const workspace = [openCode, claude, gateway];
    expect(listed(workspace)).toEqual(["claudeAgent", "gw-workspace-claude"]);
    // One the person configured, and the thread's own agent.
    const configured = { driver: "opencode", enabled: true };
    expect(listed(workspace, null, configured)).toContain("opencode");
    const current = {
      instanceId: ProviderInstanceId.make("opencode"),
      model: "opencode/big-pickle",
    };
    expect(listed(workspace, current)).toContain("opencode");
    // Nothing changes on a computer without a workspace's gateway.
    expect(listed([openCode, claude])).toEqual(["opencode", "claudeAgent"]);
  });

  it("preserves official ACP provider icon URLs on options and groups", () => {
    const iconUrl = "https://cdn.agentclientprotocol.com/registry/v1/latest/devin.svg";
    const config = {
      providers: [
        {
          instanceId: "acpRegistry_devin",
          driver: "acpRegistry",
          displayName: "Devin",
          iconUrl,
          enabled: true,
          installed: true,
          auth: { status: "authenticated" },
          models: [{ slug: "swe-2-flash", name: "SWE-2 Flash", isCustom: false }],
        },
        {
          instanceId: "codex",
          driver: "codex",
          displayName: "Codex",
          enabled: true,
          installed: true,
          auth: { status: "authenticated" },
          models: [{ slug: "gpt", name: "GPT", isCustom: false }],
        },
      ],
      settings: {
        providerInstances: {
          acpRegistry_devin: { enabled: true, driver: "acpRegistry" },
        },
        projectSettingsOverrides: {},
        providerModelPreferences: {},
      },
    } as unknown as ServerConfig;

    const options = buildModelOptions(config, null, null);
    expect(options.map((o) => [o.providerKey, o.providerIconUrl])).toEqual([
      ["acpRegistry_devin", iconUrl],
      ["codex", null],
    ]);

    const groups = groupByProvider(options);
    expect(groups.map((g) => [g.providerKey, g.providerIconUrl])).toEqual([
      ["acpRegistry_devin", iconUrl],
      ["codex", null],
    ]);
  });
});

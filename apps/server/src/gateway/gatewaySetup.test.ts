import { tokenizeCliArgs } from "@t3tools/shared/cliArgs";
import { readCustomModelEntries } from "@t3tools/shared/model";
import { describe, expect, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";

import {
  codexGatewayLaunchArgs,
  customGatewayInstances,
  customGatewayModelAgents,
  parseCodingAgents,
  parseGatewayMediaModels,
  parseGatewayModels,
  parseGeminiEndpoints,
  parseGeminiModels,
  gatewayProviderInstances,
  GATEWAY_INSTANCE_IDS,
  gatewayRefusal,
  customGatewayModels,
  customPiTarget,
  LIBRAOS_PI_TARGET,
  libraosPiModels,
  piGatewayFiles,
  withCustomGateway,
  withGatewayModels,
  withShortGatewayNames,
} from "./gatewaySetup.ts";

// Another family's model keeps its Gateway id, sits under its family and has no agent options.
const otherFamily = (slug: string, name?: string) => ({
  slug,
  ...(name ? { name } : {}),
  subProvider: slug.split("/")[0],
  capabilities: { optionDescriptors: [] },
});

const env = (
  entry: ReturnType<typeof customGatewayInstances>[number] | undefined,
  name: string,
): string | undefined => {
  const value = entry?.instance.environment?.find((variable) => variable.name === name)?.value;
  return typeof value === "string" ? value : undefined;
};
const opencodeConfigOf = (entries: ReturnType<typeof customGatewayInstances>) =>
  JSON.parse(
    env(
      entries.find(({ instanceId }) => instanceId.endsWith("-opencode")),
      "OPENCODE_CONFIG_CONTENT",
    )!,
  );
const customGateway = {
  id: "a1",
  name: "My GW",
  url: "https://gw.example.com/v1/",
  format: "openai" as const,
  key: "k1" as string | null,
  models: [{ id: "gpt-x" }],
  piAgentDir: "/state/pi-gateway/gw-a1-pi",
};

describe("gatewaySetup", () => {
  it("points a Codex session at the Gateway with one -c per setting", () => {
    expect(tokenizeCliArgs(codexGatewayLaunchArgs())).toEqual([
      "-c",
      'model_provider="libraos"',
      "-c",
      'model_providers.libraos.name="LibraOS Gateway"',
      "-c",
      'model_providers.libraos.base_url="https://api.libraos.com/v1"',
      "-c",
      'model_providers.libraos.env_key="LIBRAOS_API_KEY"',
      "-c",
      'model_providers.libraos.wire_api="responses"',
    ]);
  });

  it("lists every key model on both agents, the agent's own family first, and keeps the key out of plain values", () => {
    const [claude, codex, opencode] = gatewayProviderInstances(
      "lk_test_key_123456",
      [
        { id: "anthropic/claude-opus-5-5", name: "Claude Opus 5.5" },
        { id: "openai/gpt-5.5" },
        { id: "google/gemini-3" },
        { id: "gemini/gemini-2.5-pro", name: "Gemini 2.5 Pro" },
        { id: "Qwen/Qwen3.5-Plus" },
      ],
      "/pi",
    );
    // The own family drops its prefix to keep its catalog entry, and its full id is a row too
    // (options from that entry); the rest keep the Gateway's id.
    expect(claude?.instance.config).toEqual({
      customModels: [
        { slug: "claude-opus-5-5", name: "Claude Opus 5.5" },
        { slug: "anthropic/claude-opus-5-5", name: "Claude Opus 5.5", subProvider: "anthropic" },
        otherFamily("openai/gpt-5.5"),
        otherFamily("google/gemini-3"),
        otherFamily("gemini/gemini-2.5-pro", "Gemini 2.5 Pro"),
        otherFamily("Qwen/Qwen3.5-Plus"),
      ],
      onlyCustomModels: true,
    });
    expect(codex?.instance.config).toMatchObject({
      customModels: [
        { slug: "gpt-5.5" },
        { slug: "openai/gpt-5.5", subProvider: "openai" },
        otherFamily("anthropic/claude-opus-5-5", "Claude Opus 5.5"),
        otherFamily("google/gemini-3"),
        otherFamily("gemini/gemini-2.5-pro", "Gemini 2.5 Pro"),
        otherFamily("Qwen/Qwen3.5-Plus"),
      ],
      onlyCustomModels: true,
    });
    const opencodeConfig = JSON.parse(
      String(
        opencode?.instance.environment?.find((v) => v.name === "OPENCODE_CONFIG_CONTENT")?.value,
      ),
    );
    expect(opencodeConfig.model).toBe("libraos/anthropic/claude-opus-5-5");
    expect(Object.keys(opencodeConfig.provider.libraos.models)).toEqual([
      "anthropic/claude-opus-5-5",
      "openai/gpt-5.5",
      "google/gemini-3",
      "gemini/gemini-2.5-pro",
      "Qwen/Qwen3.5-Plus",
    ]);
    for (const instance of [claude, codex, opencode]) {
      for (const variable of instance?.instance.environment ?? []) {
        if (variable.value === "lk_test_key_123456") expect(variable.sensitive).toBe(true);
        else expect(String(variable.value)).not.toContain("lk_test_key_123456");
      }
    }
  });

  describe("on the Enterprise plan", () => {
    const key = "lk_test_key_123456";
    const models = [
      { id: "anthropic/claude-opus-5-5", name: "Claude Opus 5.5" },
      { id: "openai/gpt-5.5" },
      { id: "gemini/gemini-2.5-pro", name: "Gemini 2.5 Pro" },
      { id: "Qwen/Qwen3.5-Plus" },
      { id: "anthropic/claude-haiku-5-5" },
    ];
    const byId = (instances: ReturnType<typeof gatewayProviderInstances>) =>
      Object.fromEntries(instances.map(({ instanceId, instance }) => [instanceId, instance]));
    const slugs = (instance: { readonly config?: unknown } | undefined) =>
      readCustomModelEntries(
        (instance?.config as { customModels?: unknown } | undefined)?.customModels,
      ).map(({ slug }) => slug);
    const opencodeModels = (instance: ReturnType<typeof byId>[string] | undefined) =>
      Object.keys(
        JSON.parse(
          String(instance?.environment?.find((v) => v.name === "OPENCODE_CONFIG_CONTENT")?.value),
        ).provider.libraos.models,
      );

    it("lists each agent's own family only, and every other family where it was", () => {
      const split = byId(gatewayProviderInstances(key, models, "/pi", true));
      expect(slugs(split[GATEWAY_INSTANCE_IDS.claude])).toEqual([
        "claude-opus-5-5",
        "claude-haiku-5-5",
        "anthropic/claude-opus-5-5",
        "anthropic/claude-haiku-5-5",
        "gemini/gemini-2.5-pro",
        "Qwen/Qwen3.5-Plus",
      ]);
      expect(slugs(split[GATEWAY_INSTANCE_IDS.codex])).toEqual([
        "gpt-5.5",
        "openai/gpt-5.5",
        "gemini/gemini-2.5-pro",
        "Qwen/Qwen3.5-Plus",
      ]);
      expect(slugs(split[GATEWAY_INSTANCE_IDS.pi])).toEqual([
        "libraos/gemini/gemini-2.5-pro",
        "libraos/Qwen/Qwen3.5-Plus",
      ]);
      expect(opencodeModels(split[GATEWAY_INSTANCE_IDS.opencode])).toEqual([
        "gemini/gemini-2.5-pro",
        "Qwen/Qwen3.5-Plus",
      ]);
      expect(libraosPiModels(models, true).map((model) => model.id)).toEqual([
        "gemini/gemini-2.5-pro",
        "Qwen/Qwen3.5-Plus",
      ]);
    });

    it("changes nothing without it, and a plan change refreshes the lists both ways", () => {
      const unsplit = byId(gatewayProviderInstances(key, models, "/pi"));
      expect(byId(gatewayProviderInstances(key, models, "/pi", false))).toEqual(unsplit);
      expect(libraosPiModels(models, false)).toBe(models);
      // Every model, and a bare row besides for each of the agent's own family.
      for (const [agent, own] of [
        ["claude", 2],
        ["codex", 1],
        ["pi", 0],
      ] as const) {
        expect(slugs(unsplit[GATEWAY_INSTANCE_IDS[agent]])).toHaveLength(models.length + own);
      }
      expect(opencodeModels(unsplit[GATEWAY_INSTANCE_IDS.opencode])).toHaveLength(models.length);

      const split = withGatewayModels(unsplit, models, models, true);
      expect(split).toEqual(byId(gatewayProviderInstances(key, models, "/pi", true)));
      expect(withGatewayModels(split, models, models, true)).toBe(split);
      const back = withGatewayModels(split, models);
      for (const agent of ["claude", "codex", "pi"] as const) {
        const id = GATEWAY_INSTANCE_IDS[agent];
        expect(back[id]).toEqual(unsplit[id]);
      }
      // opencode keeps the default it has while the Gateway still serves it.
      expect(opencodeModels(back[GATEWAY_INSTANCE_IDS.opencode])).toEqual(
        opencodeModels(unsplit[GATEWAY_INSTANCE_IDS.opencode]),
      );
    });
  });

  it("keeps both rows of a model when the key adds or drops its bare id", () => {
    const key = "lk_test_key_123456";
    const fullOnly = [
      { id: "openai/gpt-5.5", name: "GPT 5.5" },
      { id: "anthropic/claude-opus-5-5" },
    ];
    const both = [
      { id: "openai/gpt-5.5", name: "GPT 5.5" },
      { id: "gpt-5.5", name: "Standalone GPT route" },
      { id: "anthropic/claude-opus-5-5" },
      { id: "claude-opus-5-5" },
    ];
    const initial = Object.fromEntries(
      gatewayProviderInstances(key, both, "/pi").map(({ instanceId, instance }) => [
        instanceId,
        instance,
      ]),
    );
    const entries = (config: unknown) =>
      readCustomModelEntries((config as { customModels?: unknown } | undefined)?.customModels).map(
        ({ slug, subProvider }) => [slug, subProvider],
      );
    // A thread, favorite or hidden model saved as `gpt-5.5` or `openai/gpt-5.5` names the same row
    // whether or not the key also lists the bare id.
    for (const models of [fullOnly, both, fullOnly]) {
      const after = withGatewayModels(initial, models);
      expect(entries(after[GATEWAY_INSTANCE_IDS.codex]?.config)).toEqual([
        ["gpt-5.5", undefined],
        ["openai/gpt-5.5", "openai"],
        ["anthropic/claude-opus-5-5", "anthropic"],
        ...(models === both ? [["claude-opus-5-5", undefined]] : []),
      ]);
      expect(entries(after[GATEWAY_INSTANCE_IDS.claude]?.config)).toEqual([
        ["claude-opus-5-5", undefined],
        ["anthropic/claude-opus-5-5", "anthropic"],
        ["openai/gpt-5.5", "openai"],
        ...(models === both ? [["gpt-5.5", undefined]] : []),
      ]);
    }
  });

  it("names the Gateway's agents `<Agent> · LibraOS`", () => {
    const names = gatewayProviderInstances(
      "lk_test_key_123456",
      [{ id: "openai/gpt-5.5" }],
      "/pi",
    ).map(({ instance }) => instance.displayName);
    expect(names).toEqual([
      "Claude Code · LibraOS",
      "Codex · LibraOS",
      "opencode · LibraOS",
      "Pi · LibraOS",
      "Antigravity · LibraOS",
    ]);
  });

  it("adds Antigravity at the Gateway's Gemini API with the key as its Gemini API key", () => {
    const key = "lk_test_key_123456";
    const entry = gatewayProviderInstances(key, [{ id: "openai/gpt-5.5" }], "/pi").find(
      ({ instanceId }) => instanceId === GATEWAY_INSTANCE_IDS.antigravity,
    );
    expect(entry?.instance).toEqual({
      driver: "antigravity",
      displayName: "Antigravity · LibraOS",
      enabled: true,
      environment: [
        { name: "GOOGLE_GEMINI_BASE_URL", value: "https://api.libraos.com", sensitive: false },
      ],
      config: { authMethod: "gemini-api-key", apiKey: key },
    });
    // agy's own catalog is the list: the key's ids, split or not, never reach it.
    const enterprise = gatewayProviderInstances(key, [{ id: "openai/gpt-5.5" }], "/pi", true);
    expect(enterprise.at(-1)?.instance).toEqual(entry?.instance);
    // Its own profile directory keeps the person's ~/.gemini and Google sign-in apart: no HOME
    // or GEMINI_HOME here, and no setting names another directory.
    expect(entry?.instance.environment?.map(({ name }) => name)).toEqual([
      "GOOGLE_GEMINI_BASE_URL",
    ]);
    // A custom gateway in one format speaks OpenAI's or Anthropic's API only: no Antigravity.
    for (const format of ["openai", "anthropic"] as const) {
      expect(
        customGatewayInstances({ ...customGateway, format }).map(({ instance }) => instance.driver),
      ).not.toContain("antigravity");
    }
  });

  it("gives a gateway in both formats Antigravity at its origin, the key only as a secret setting", () => {
    for (const url of ["https://40.49.6.2:18643", "https://40.49.6.2:18643/v1/"]) {
      const entry = customGatewayInstances({ ...customGateway, url, format: "both" }).find(
        ({ instanceId }) => instanceId === "gw-a1-antigravity",
      );
      expect(entry?.instance).toEqual({
        driver: "antigravity",
        displayName: "Antigravity · My GW",
        enabled: true,
        // agy adds /v1beta itself; no HOME or GEMINI_HOME, so ~/.gemini stays the person's.
        environment: [
          { name: "GOOGLE_GEMINI_BASE_URL", value: "https://40.49.6.2:18643", sensitive: false },
        ],
        config: { authMethod: "gemini-api-key", apiKey: "k1" },
      });
    }
    // Without a key there is nothing for agy to send, so no Antigravity.
    expect(
      customGatewayInstances({ ...customGateway, format: "both", key: null }).map(
        ({ instanceId }) => instanceId,
      ),
    ).not.toContain("gw-a1-antigravity");
    const current = Object.fromEntries(
      customGatewayInstances({ ...customGateway, format: "both" }).map(
        ({ instanceId, instance }) => [instanceId, instance],
      ),
    );
    const renamed = withCustomGateway(
      current,
      { ...customGateway, format: "both", name: "Work" },
      null,
    );
    expect(renamed[ProviderInstanceId.make("gw-a1-antigravity")]).toMatchObject({
      ...current[ProviderInstanceId.make("gw-a1-antigravity")],
      displayName: "Antigravity · Work",
    });
  });

  it("shortens the old default names of the Gateway's agents, never a name the person chose", () => {
    const current = Object.fromEntries(
      gatewayProviderInstances("lk_test_key_123456", [], "/pi").map(({ instanceId, instance }) => [
        instanceId,
        instance,
      ]),
    );
    const old = {
      ...current,
      [GATEWAY_INSTANCE_IDS.claude]: {
        ...current[GATEWAY_INSTANCE_IDS.claude]!,
        displayName: "Claude Code · LibraOS Gateway",
      },
      [GATEWAY_INSTANCE_IDS.codex]: {
        ...current[GATEWAY_INSTANCE_IDS.codex]!,
        displayName: "My Codex",
      },
      [GATEWAY_INSTANCE_IDS.pi]: {
        ...current[GATEWAY_INSTANCE_IDS.pi]!,
        displayName: "Pi · LibraOS Gateway",
      },
      // Another agent with the old name is not a Gateway agent.
      [ProviderInstanceId.make("pi")]: {
        driver: "pi" as never,
        displayName: "Pi · LibraOS Gateway",
      },
    };
    const next = withShortGatewayNames(old);
    expect(next[GATEWAY_INSTANCE_IDS.claude]?.displayName).toBe("Claude Code · LibraOS");
    expect(next[GATEWAY_INSTANCE_IDS.pi]?.displayName).toBe("Pi · LibraOS");
    expect(next[GATEWAY_INSTANCE_IDS.codex]?.displayName).toBe("My Codex");
    expect(next[GATEWAY_INSTANCE_IDS.opencode]?.displayName).toBe("opencode · LibraOS");
    expect(next[ProviderInstanceId.make("pi")]?.displayName).toBe("Pi · LibraOS Gateway");
    expect(next[GATEWAY_INSTANCE_IDS.pi]?.environment).toBe(
      current[GATEWAY_INSTANCE_IDS.pi]?.environment,
    );
    expect(withShortGatewayNames(next)).toBe(next);
    expect(withShortGatewayNames(current)).toBe(current);
  });

  it("changes only the model lists of the Gateway agents still present", () => {
    const key = "lk_test_key_123456";
    const before = [
      { id: "anthropic/claude-opus-5-5" },
      { id: "openai/gpt-5.5" },
      { id: "gemini/gemini-2.5-pro" },
    ];
    const current = Object.fromEntries(
      gatewayProviderInstances(key, before, "/pi")
        .filter(({ instanceId }) => instanceId !== "libraosOpencode")
        .map(({ instanceId, instance }) => [instanceId, instance]),
    );
    expect(withGatewayModels(current, before)).toBe(current);

    // The user's own launch option and proxy on the Codex agent.
    const codex = current[GATEWAY_INSTANCE_IDS.codex]!;
    const userArgs = `${codexGatewayLaunchArgs()} -c 'model_reasoning_summary="none"'`;
    const proxy = { name: "HTTPS_PROXY", value: "http://proxy:3128", sensitive: false };
    const edited = {
      ...current,
      [GATEWAY_INSTANCE_IDS.codex]: {
        ...codex,
        environment: [...(codex.environment ?? []), proxy],
        config: { ...(codex.config as object), launchArgs: userArgs },
      },
    };
    // The key dropped Claude Opus and Gemini: both agents lose them.
    const next = withGatewayModels(edited, [{ id: "openai/gpt-6-luna" }]);
    expect(next[GATEWAY_INSTANCE_IDS.codex]?.config).toEqual({
      setupMode: "existing",
      launchArgs: userArgs,
      customModels: [{ slug: "gpt-6-luna" }, { slug: "openai/gpt-6-luna", subProvider: "openai" }],
      onlyCustomModels: true,
    });
    expect(next[GATEWAY_INSTANCE_IDS.codex]?.environment).toEqual(
      edited[GATEWAY_INSTANCE_IDS.codex]?.environment,
    );
    expect(next[GATEWAY_INSTANCE_IDS.claude]?.config).toEqual({
      customModels: [otherFamily("openai/gpt-6-luna")],
      onlyCustomModels: true,
    });
    expect(next[GATEWAY_INSTANCE_IDS.claude]?.environment).toBe(
      current[GATEWAY_INSTANCE_IDS.claude]?.environment,
    );
    expect(next).not.toHaveProperty(GATEWAY_INSTANCE_IDS.opencode);

    // A Claude agent connected by an older build learns to send the picked id as it is.
    const claude = current[GATEWAY_INSTANCE_IDS.claude]!;
    const older = {
      ...current,
      [GATEWAY_INSTANCE_IDS.claude]: {
        ...claude,
        environment: (claude.environment ?? []).filter(
          ({ name }) => !name.startsWith("CLAUDE_CODE_"),
        ),
      },
    };
    expect(withGatewayModels(older, before)[GATEWAY_INSTANCE_IDS.claude]?.environment).toEqual(
      claude.environment,
    );
  });

  it("keeps no copy of the key on the Gateway's Claude agent, which launches read at each start", () => {
    const key = "lk_test_key_123456";
    const models = [{ id: "anthropic/claude-opus-5-5" }];
    const instances = gatewayProviderInstances(key, models, "/pi");
    const current = Object.fromEntries(
      instances.map(({ instanceId, instance }) => [instanceId, instance]),
    );
    const claude = current[GATEWAY_INSTANCE_IDS.claude]!;
    const [claudeEntry, codexEntry] = instances;
    expect(claudeEntry?.instance.environment?.map(({ name }) => name)).not.toContain(
      "ANTHROPIC_API_KEY",
    );
    expect(env(claudeEntry, "ANTHROPIC_BASE_URL")).toBe("https://api.libraos.com");
    expect(env(claudeEntry, "ANTHROPIC_AUTH_TOKEN")).toBeUndefined();
    // Codex, opencode and Pi have no settings layer to send the connected key: they keep theirs.
    expect(env(codexEntry, "LIBRAOS_API_KEY")).toBe(key);

    // A Claude agent an older build signed in loses its copy at the next Refresh.
    const storedKey = { name: "ANTHROPIC_API_KEY", value: key, sensitive: true };
    const older = {
      ...current,
      [GATEWAY_INSTANCE_IDS.claude]: {
        ...claude,
        environment: [...(claude.environment ?? []), storedKey],
      },
    };
    expect(withGatewayModels(older, models)[GATEWAY_INSTANCE_IDS.claude]?.environment).toEqual(
      claude.environment,
    );
    // Sent elsewhere by hand, the agent's key is that endpoint's and stays.
    const relay = {
      ...current,
      [GATEWAY_INSTANCE_IDS.claude]: {
        ...claude,
        environment: [
          ...(claude.environment ?? []).filter(({ name }) => name !== "ANTHROPIC_BASE_URL"),
          { name: "ANTHROPIC_BASE_URL", value: "https://relay.example", sensitive: false },
          storedKey,
        ],
      },
    };
    expect(withGatewayModels(relay, models)).toBe(relay);
  });

  it("offers Claude Code only the ids it sends as they are", () => {
    const [claude, codex] = gatewayProviderInstances(
      "lk_test_key_123456",
      [
        { id: "anthropic/opusplan" },
        { id: "anthropic/opus" },
        { id: "anthropic/claude-opus-4-1" },
        { id: "best" },
        { id: "default" },
        { id: "Sonnet" },
        { id: "haiku" },
        { id: "gemini/gemini-2.5-pro[1m]" },
      ],
      "/pi",
    );
    // No legacy remap (`claude-opus-4-1` to the current Opus), no fallback to another model.
    expect(
      claude?.instance.environment?.filter(({ name }) => name.startsWith("CLAUDE_CODE_")),
    ).toEqual([
      { name: "CLAUDE_CODE_DISABLE_LEGACY_MODEL_REMAP", value: "1", sensitive: false },
      { name: "CLAUDE_CODE_NO_MODEL_FALLBACK", value: "1", sensitive: false },
    ]);
    const slugs = (config: unknown) =>
      readCustomModelEntries((config as { customModels?: unknown } | undefined)?.customModels).map(
        ({ slug }) => slug,
      );
    // Claude Code swaps aliases for its own models; only the lowercase family names are pinned.
    expect(slugs(claude?.instance.config)).toEqual([
      "opus",
      "claude-opus-4-1",
      "anthropic/opus",
      "anthropic/claude-opus-4-1",
      "anthropic/opusplan",
      "haiku",
    ]);
    expect(slugs(codex?.instance.config)).toEqual([
      "anthropic/opusplan",
      "anthropic/opus",
      "anthropic/claude-opus-4-1",
      "best",
      "default",
      "Sonnet",
      "haiku",
      "gemini/gemini-2.5-pro[1m]",
    ]);
  });

  it("gives opencode the new list without touching its other variables", () => {
    const key = "lk_test_key_123456";
    const opencode = gatewayProviderInstances(key, [{ id: "openai/gpt-5.5" }], "/pi").find(
      ({ instanceId }) => instanceId === "libraosOpencode",
    )!.instance;
    const proxy = { name: "HTTPS_PROXY", value: "http://proxy:3128", sensitive: false };
    // What the user set in the inline config: a preference, a model option and their default.
    const userConfig = JSON.parse(String(opencode.environment![1]?.value));
    userConfig.autoupdate = false;
    userConfig.model = "libraos/openai/gpt-6-luna";
    userConfig.provider.libraos.models = { "openai/gpt-6-luna": { limit: { context: 1000 } } };
    const next = withGatewayModels(
      {
        [GATEWAY_INSTANCE_IDS.opencode]: {
          ...opencode,
          environment: [
            opencode.environment![0]!,
            { ...opencode.environment![1]!, value: JSON.stringify(userConfig) },
            proxy,
          ],
          // Added while an older build still offered the control; the key does not serve it.
          config: { enabled: true, customModels: [{ slug: "libraos/openai/gpt-unserved" }] },
        },
      },
      [{ id: "openai/gpt-6-luna" }, { id: "openai/gpt-6-astra" }],
    );
    expect(next[GATEWAY_INSTANCE_IDS.opencode]?.config).toEqual({
      enabled: true,
      customModels: [],
    });
    const environment = next[GATEWAY_INSTANCE_IDS.opencode]?.environment ?? [];
    expect(environment.map((variable) => variable.name)).toEqual([
      "LIBRAOS_API_KEY",
      "OPENCODE_CONFIG_CONTENT",
      "HTTPS_PROXY",
    ]);
    const config = JSON.parse(String(environment[1]?.value));
    expect(config.provider.libraos.models).toEqual({
      "openai/gpt-6-luna": { limit: { context: 1000 } },
      "openai/gpt-6-astra": {},
    });
    expect(config.autoupdate).toBe(false);
    expect(config.model).toBe("libraos/openai/gpt-6-luna");
    expect(config.provider.libraos.options.baseURL).toBe("https://api.libraos.com/v1");
  });

  it("limits agents connected before #117 to the models they already list", () => {
    const { onlyCustomModels: _flag, ...config } = gatewayProviderInstances(
      "lk_test_key_123456",
      [{ id: "openai/gpt-5.5" }],
      "/pi",
    ).find(({ instanceId }) => instanceId === "libraosCodex")!.instance.config as Record<
      string,
      unknown
    >;
    const codex = { driver: "codex", enabled: true, config } as never;
    const next = withGatewayModels({ [GATEWAY_INSTANCE_IDS.codex]: codex }, null);
    expect(next[GATEWAY_INSTANCE_IDS.codex]?.config).toEqual({
      ...config,
      onlyCustomModels: true,
    });
  });

  it("shows the Gateway's own message for a refused key", () => {
    expect(
      gatewayRefusal(401, {
        error: { message: "This API key is not valid.", type: "invalid_api_key" },
      }),
    ).toBe("This API key is not valid.");
    expect(gatewayRefusal(502, "<html>")).toBe("LibraOS Gateway answered HTTP 502.");
    const echoed = (message: string) => gatewayRefusal(401, { error: { message } });
    expect(echoed("Key lk_live_0123456789abcdef was revoked.\nat auth.ts:12")).toBe(
      "Key [redacted] was revoked.",
    );
    expect(echoed("Bad header: Bearer lk_x.y")).toBe("Bad header: [redacted]");
    expect(echoed("x".repeat(500))).toHaveLength(200);
  });

  it("a gateway named OpenAI is not Codex's own OpenAI provider", () => {
    const [codex] = customGatewayInstances({ ...customGateway, name: "OpenAI" });
    expect(codex?.instance.displayName).toBe("Codex · OpenAI");
    const config = codex?.instance.config as { launchArgs: string };
    expect(tokenizeCliArgs(config.launchArgs)).toContain(
      'model_providers.gw_a1.name="OpenAI (gw.example.com)"',
    );
  });

  it("openai format builds codex and opencode with one /v1", () => {
    const entries = customGatewayInstances(customGateway);
    expect(entries.map(({ instanceId }) => instanceId)).toEqual([
      "gw-a1-codex",
      "gw-a1-opencode",
      "gw-a1-pi",
    ]);
    const [codex] = entries;
    expect(codex?.instance.displayName).toBe("Codex · My GW");
    expect(codex?.instance.environment).toEqual([
      { name: "CUSTOM_GATEWAY_API_KEY", value: "k1", sensitive: true },
    ]);
    const config = codex?.instance.config as { launchArgs: string };
    expect(tokenizeCliArgs(config.launchArgs)).toEqual([
      "-c",
      'model_provider="gw_a1"',
      "-c",
      'model_providers.gw_a1.name="My GW"',
      "-c",
      'model_providers.gw_a1.base_url="https://gw.example.com/v1"',
      "-c",
      'model_providers.gw_a1.env_key="CUSTOM_GATEWAY_API_KEY"',
      "-c",
      'model_providers.gw_a1.wire_api="responses"',
    ]);
    expect(codex?.instance.config).toMatchObject({
      customModels: [{ slug: "gpt-x" }],
      onlyCustomModels: true,
    });
    const opencode = opencodeConfigOf(entries).provider.gw_a1;
    expect(opencode.npm).toBe("@ai-sdk/openai-compatible");
    expect(opencode.options).toEqual({
      baseURL: "https://gw.example.com/v1",
      apiKey: "{env:CUSTOM_GATEWAY_API_KEY}",
    });
  });

  it("anthropic format builds claude and opencode without /v1 for claude", () => {
    for (const url of [
      "https://gw.example.com",
      "https://gw.example.com/",
      "https://gw.example.com/v1",
    ]) {
      const entries = customGatewayInstances({ ...customGateway, url, format: "anthropic" });
      expect(entries.map(({ instanceId }) => instanceId)).toEqual([
        "gw-a1-claude",
        "gw-a1-opencode",
      ]);
      expect(env(entries[0], "ANTHROPIC_BASE_URL")).toBe("https://gw.example.com");
      // One agent per format, so a custom gateway keeps its ids as given and Claude Code's defaults.
      expect(entries[0]?.instance.environment?.map(({ name }) => name)).toEqual([
        "ANTHROPIC_BASE_URL",
        "ANTHROPIC_API_KEY",
      ]);
      expect(entries[0]?.instance.config).toEqual({
        customModels: [{ slug: "gpt-x" }],
        onlyCustomModels: true,
      });
      const opencode = opencodeConfigOf(entries).provider.gw_a1;
      expect(opencode.npm).toBe("@ai-sdk/anthropic");
      expect(opencode.options.baseURL).toBe("https://gw.example.com/v1");
    }
  });

  it("both formats share a key and model list while using each agent's endpoint", () => {
    for (const url of ["https://gw.example.com", "https://gw.example.com/v1/"]) {
      const entries = customGatewayInstances({ ...customGateway, url, format: "both" });
      expect(entries.map(({ instanceId }) => instanceId)).toEqual([
        "gw-a1-claude",
        "gw-a1-codex",
        "gw-a1-opencode",
        "gw-a1-pi",
        "gw-a1-antigravity",
      ]);
      const [claude, codex] = entries;
      expect(claude?.instance.displayName).toBe("Claude Code · My GW");
      expect(env(claude, "ANTHROPIC_BASE_URL")).toBe("https://gw.example.com");
      expect(env(claude, "ANTHROPIC_API_KEY")).toBe("k1");
      expect(env(codex, "CUSTOM_GATEWAY_API_KEY")).toBe("k1");
      const config = codex?.instance.config as { launchArgs: string };
      expect(tokenizeCliArgs(config.launchArgs)).toContain(
        'model_providers.gw_a1.base_url="https://gw.example.com/v1"',
      );
      expect(tokenizeCliArgs(config.launchArgs)).toContain(
        'model_providers.gw_a1.env_key="CUSTOM_GATEWAY_API_KEY"',
      );
      for (const entry of [claude, codex]) {
        expect(entry?.instance.config).toMatchObject({
          customModels: [{ slug: "gpt-x" }],
          onlyCustomModels: true,
        });
      }
      expect(opencodeConfigOf(entries).provider.gw_a1.npm).toBe("@ai-sdk/openai-compatible");
    }
  });

  it("no key writes no key", () => {
    for (const format of ["openai", "anthropic"] as const) {
      const entries = customGatewayInstances({ ...customGateway, format, key: null });
      for (const { instance } of entries) {
        expect(instance.environment?.filter((variable) => variable.sensitive)).toEqual([]);
        expect(JSON.stringify(instance.config)).not.toContain("env_key");
      }
      expect(opencodeConfigOf(entries).provider.gw_a1.options).not.toHaveProperty("apiKey");
    }
  });

  it("a renamed custom gateway renames its agents and keeps its key and models", () => {
    const current = Object.fromEntries(
      customGatewayInstances(customGateway).map(({ instanceId, instance }) => [
        instanceId,
        instance,
      ]),
    );
    const renamed = { ...customGateway, name: "Work" };
    const next = withCustomGateway(current, renamed, null);
    expect(next[ProviderInstanceId.make("gw-a1-codex")]?.displayName).toBe("Codex · Work");
    expect(next[ProviderInstanceId.make("gw-a1-codex")]?.environment).toEqual(
      current[ProviderInstanceId.make("gw-a1-codex")]?.environment,
    );
    expect(next[ProviderInstanceId.make("gw-a1-codex")]?.config).toEqual(
      customGatewayInstances({ ...renamed, key: "k1" })[0]?.instance.config,
    );
    expect(next[ProviderInstanceId.make("gw-a1-opencode")]?.displayName).toBe("opencode · Work");
    const opencode = JSON.parse(
      String(next[ProviderInstanceId.make("gw-a1-opencode")]?.environment?.[1]?.value),
    );
    expect(opencode.provider.gw_a1.name).toBe("Work");
    expect(Object.keys(opencode.provider.gw_a1.models)).toEqual(["gpt-x"]);
    expect(next[ProviderInstanceId.make("gw-a1-pi")]?.displayName).toBe("Pi · Work");
    expect(next[ProviderInstanceId.make("gw-a1-pi")]?.environment).toEqual(
      current[ProviderInstanceId.make("gw-a1-pi")]?.environment,
    );
    expect(withCustomGateway(next, renamed, null)).toBe(next);
  });

  it("a gateway with only its Pi agent keeps its list there, and a new list reaches it", () => {
    const current = Object.fromEntries(
      customGatewayInstances(customGateway)
        .filter(({ instanceId }) => instanceId === "gw-a1-pi")
        .map(({ instanceId, instance }) => [instanceId, instance]),
    );
    expect(customGatewayModels(current, "a1")).toEqual([{ id: "gpt-x" }]);
    const next = withCustomGateway(current, customGateway, [{ id: "gpt-y", name: "Y" }]);
    expect(next[ProviderInstanceId.make("gw-a1-pi")]?.config).toEqual({
      customModels: [{ slug: "gw_a1/gpt-y", name: "Y" }],
    });
    expect(customGatewayModels(next, "a1")).toEqual([{ id: "gpt-y", name: "Y" }]);
  });

  it("an Anthropic-format gateway gets no Pi agent", () => {
    const entries = customGatewayInstances({ ...customGateway, format: "anthropic" });
    expect(entries.map(({ instanceId }) => instanceId)).not.toContain("gw-a1-pi");
  });
});

// Shaped like a Computing Gateway's answers, with invented models.
const CHAT = { "/v1/chat/completions": "yes", "/v1/messages": "yes", "/v1/responses": "unknown" };
const GEMINI_ONLY = {
  "/v1/chat/completions": "no",
  "/v1/messages": "no",
  "/v1/responses": "no",
  "/v1beta/models/{model}:generateContent": "yes",
};
const computingModels = {
  object: "list",
  data: [
    { id: "acme/rerank-v2", type: "chat", endpoints: CHAT },
    { id: "acme/Text-Embedding-8B", type: "chat", endpoints: CHAT },
    { id: "acme/coder-35b", type: "chat", endpoints: CHAT },
    { id: "claude-sonnet-9-1", type: "chat", endpoints: CHAT },
    { id: "gpt-9.2-sol", type: "chat", endpoints: CHAT },
    { id: "gemini-9-flash", type: "chat", endpoints: GEMINI_ONLY },
  ],
};
const heldTo = (model: string, held: ReadonlyArray<string>) => ({
  model,
  subscription_login: held.length > 0 ? "yes" : "no",
  subscription_held_to: held,
  coding_agent_rule: "no",
  coding_agent_rule_held_to: [],
});
const computingAgents = {
  subscription_logins: "allowed",
  coding_agent_rule: { enabled: false, setting_read: true },
  coding_agents: ["antigravity", "claude_code", "codex", "cursor", "opencode", "pi"],
  models: [
    heldTo("acme/coder-35b", []),
    heldTo("claude-sonnet-9-1", ["claude_code"]),
    heldTo("gpt-9.2-sol", ["codex"]),
    { ...heldTo("gemini-9-flash", []), unavailable: true },
  ],
};

describe("a gateway's models by agent", () => {
  it("leaves embedding and reranker models out of chat, whatever type the gateway gives them", () => {
    expect(parseGatewayModels(computingModels)?.map((model) => model.id)).toEqual([
      "acme/coder-35b",
      "claude-sonnet-9-1",
      "gpt-9.2-sol",
      "gemini-9-flash",
    ]);
    expect(parseGatewayMediaModels(computingModels)).toEqual([
      { id: "acme/rerank-v2", kind: "other" },
      { id: "acme/Text-Embedding-8B", kind: "other" },
    ]);
    // Engine's `chat` wins over the id: false hides a model, true keeps one.
    const engine = {
      data: [
        { id: "acme/plain", chat: false },
        { id: "acme/bge-small", chat: true },
        { id: "acme/bge-large" },
      ],
    };
    expect(parseGatewayModels(engine)).toEqual([{ id: "acme/bge-small" }]);
  });

  it("reads which agents hold each model, and which models only Gemini's own API serves", () => {
    expect(parseCodingAgents(computingAgents)).toEqual(
      new Map([
        ["claude-sonnet-9-1", ["claude"]],
        ["gpt-9.2-sol", ["codex"]],
      ]),
    );
    expect(parseGeminiEndpoints(computingModels)).toEqual(
      new Map([["gemini-9-flash", { only: true }]]),
    );
    // The rule's agents count only while it is on; both kinds held, an agent must be in both.
    const ruled = {
      coding_agent_rule: { enabled: true },
      models: [
        { model: "a", subscription_held_to: [], coding_agent_rule_held_to: ["codex", "pi"] },
        {
          model: "b",
          subscription_login: "may",
          subscription_held_to: ["codex"],
          coding_agent_rule_held_to: ["codex", "pi"],
        },
        { model: "c", subscription_login: "yes", subscription_held_to: [] },
      ],
    };
    expect(parseCodingAgents(ruled)).toEqual(
      new Map([
        ["a", ["codex", "pi"]],
        ["b", ["codex"]],
        ["c", []],
      ]),
    );
    expect(
      parseCodingAgents({ ...ruled, coding_agent_rule: { enabled: false } })?.get("a"),
    ).toBeUndefined();
    expect(parseCodingAgents({ data: [] })).toBeNull();
    expect(
      parseGeminiModels({
        models: [
          {
            name: "models/gemini-9-flash",
            baseModelId: "gemini-9-flash",
            supportedGenerationMethods: ["generateContent", "countTokens"],
          },
          { name: "models/text-embedding-9", supportedGenerationMethods: ["embedContent"] },
        ],
      }),
    ).toEqual(["gemini-9-flash"]);
  });

  it("offers a held model only with its agents and a Gemini-native one only with Antigravity", () => {
    const models = parseGatewayModels(computingModels) ?? [];
    const modelAgents = customGatewayModelAgents(
      models,
      parseCodingAgents(computingAgents),
      parseGeminiEndpoints(computingModels),
    );
    expect(modelAgents).toEqual({
      "claude-sonnet-9-1": ["claude"],
      "gpt-9.2-sol": ["codex"],
      "gemini-9-flash": ["antigravity"],
    });
    const entries = customGatewayInstances({
      ...customGateway,
      format: "both",
      models,
      modelAgents,
    });
    const listed = (agent: string) => {
      const entry = entries.find(({ instanceId }) => instanceId === `gw-a1-${agent}`);
      return readCustomModelEntries(
        (entry?.instance.config as { customModels?: unknown } | undefined)?.customModels,
      ).map((model) => model.slug);
    };
    expect(listed("claude")).toEqual(["acme/coder-35b", "claude-sonnet-9-1"]);
    expect(listed("codex")).toEqual(["acme/coder-35b", "gpt-9.2-sol"]);
    expect(listed("pi")).toEqual(["gw_a1/acme/coder-35b"]);
    expect(listed("antigravity")).toEqual(["gemini-9-flash"]);
    expect(Object.keys(opencodeConfigOf(entries).provider.gw_a1.models)).toEqual([
      "acme/coder-35b",
    ]);
    // The gateway's whole list is read back from its agents' shares.
    const current = Object.fromEntries(
      entries.map(({ instanceId, instance }) => [instanceId, instance]),
    );
    expect(customGatewayModels(current, "a1")?.map((model) => model.id)).toEqual([
      "acme/coder-35b",
      "gpt-9.2-sol",
      "claude-sonnet-9-1",
      "gemini-9-flash",
    ]);
    // A refresh that drops the Gemini model leaves Antigravity on agy's own list.
    const refreshed = withCustomGateway(
      current,
      { ...customGateway, format: "both", modelAgents },
      models.filter((model) => model.id !== "gemini-9-flash"),
    );
    expect(refreshed[ProviderInstanceId.make("gw-a1-antigravity")]?.config).not.toHaveProperty(
      "customModels",
    );
  });

  it("gives every agent but Antigravity every model when the gateway says nothing", () => {
    const models = [{ id: "acme/coder-35b" }, { id: "claude-sonnet-9-1" }];
    expect(customGatewayModelAgents(models, null, new Map())).toBeUndefined();
    const entries = customGatewayInstances({ ...customGateway, format: "both", models });
    for (const agent of ["claude", "codex"]) {
      const entry = entries.find(({ instanceId }) => instanceId === `gw-a1-${agent}`);
      expect(entry?.instance.config).toMatchObject({
        customModels: [{ slug: "acme/coder-35b" }, { slug: "claude-sonnet-9-1" }],
      });
    }
    const antigravity = entries.find(({ instanceId }) => instanceId === "gw-a1-antigravity");
    expect(antigravity?.instance.config).not.toHaveProperty("customModels");
  });
});

describe("piGatewayFiles", () => {
  const models = [{ id: "openai/gpt-5.5" }, { id: "anthropic/claude-opus-5-5", name: "Opus" }];

  it("makes the gateway Pi's only provider, the key named by its variable", () => {
    const files = piGatewayFiles(LIBRAOS_PI_TARGET, models, undefined);
    expect(JSON.parse(files.models)).toEqual({
      providers: {
        libraos: {
          baseUrl: "https://api.libraos.com/v1",
          api: "openai-completions",
          apiKey: "$LIBRAOS_API_KEY",
          models: [{ id: "openai/gpt-5.5" }, { id: "anthropic/claude-opus-5-5", name: "Opus" }],
        },
      },
    });
    expect(JSON.parse(files.settings)).toEqual({
      defaultProvider: "libraos",
      defaultModel: "anthropic/claude-opus-5-5",
    });
  });

  it("a keyless custom gateway gets a placeholder key and its own /v1 base", () => {
    const target = customPiTarget({ id: "a1", url: "http://localhost:4000/v1/" }, false);
    const provider = JSON.parse(piGatewayFiles(target, models, undefined).models).providers.gw_a1;
    expect(provider.baseUrl).toBe("http://localhost:4000/v1");
    expect(provider.apiKey).toBe("none");
  });

  it("keeps what Pi saved and its model while the gateway still serves it", () => {
    const saved = JSON.stringify({
      defaultProvider: "libraos",
      defaultModel: "openai/gpt-5.5",
      theme: "dark",
    });
    expect(JSON.parse(piGatewayFiles(LIBRAOS_PI_TARGET, models, saved).settings)).toEqual({
      defaultProvider: "libraos",
      defaultModel: "openai/gpt-5.5",
      theme: "dark",
    });
    const gone = piGatewayFiles(LIBRAOS_PI_TARGET, [{ id: "openai/gpt-6" }], saved);
    expect(JSON.parse(gone.settings)).toEqual({
      defaultProvider: "libraos",
      defaultModel: "openai/gpt-6",
      theme: "dark",
    });
    expect(JSON.parse(piGatewayFiles(LIBRAOS_PI_TARGET, models, "{not json").settings)).toEqual({
      defaultProvider: "libraos",
      defaultModel: "anthropic/claude-opus-5-5",
    });
  });
});

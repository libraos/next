import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  defaultInstanceIdForDriver,
  ProviderDriverKind,
<<<<<<< HEAD
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
=======
} from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
>>>>>>> upstream/main
import { createModelCapabilities } from "@t3tools/shared/model";
import { assert, it } from "@effect/vitest";

import { hydrateCachedProvider } from "./providerStatusCache.ts";

const emptyCapabilities = createModelCapabilities({ optionDescriptors: [] });
const CODEX_DRIVER = ProviderDriverKind.make("codex");

const makeProvider = (
  provider: ProviderDriverKind,
  overrides?: Partial<ServerProvider>,
): ServerProvider => ({
  instanceId: defaultInstanceIdForDriver(provider),
  driver: provider,
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-04-11T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
  ...overrides,
});

it.layer(NodeServices.layer)("providerStatusCache", (it) => {
  it("hydrates cached provider status while preserving current settings-derived models", () => {
    const cachedCodex = makeProvider(CODEX_DRIVER, {
      checkedAt: "2026-04-10T12:00:00.000Z",
      auth: { status: "authenticated", subscriptionSharing: true },
      models: [
        {
          slug: "gpt-5-mini",
          name: "GPT-5 Mini",
          isCustom: false,
          supportsAudioInput: true,
          capabilities: emptyCapabilities,
        },
      ],
      message: "Cached message",
      skills: [
        {
          name: "github:gh-fix-ci",
          path: "/tmp/skills/gh-fix-ci/SKILL.md",
          enabled: true,
          displayName: "CI Debug",
        },
      ],
    });
    const fallbackCodex = makeProvider(CODEX_DRIVER, {
      auth: { status: "unknown", subscriptionSharing: true },
      models: [
        {
          slug: "gpt-5.4",
          name: "GPT-5.4",
          isCustom: false,
          capabilities: emptyCapabilities,
        },
      ],
      message: "Pending refresh",
    });

    const cliCache = { ...cachedCodex, auth: { status: "authenticated" as const } };
    assert.strictEqual(
      hydrateCachedProvider({ cachedProvider: cliCache, fallbackProvider: fallbackCodex }),
      fallbackCodex,
    );
    assert.deepStrictEqual(
      hydrateCachedProvider({
        cachedProvider: cachedCodex,
        fallbackProvider: fallbackCodex,
      }),
      {
        ...fallbackCodex,
        models: [
          ...fallbackCodex.models,
          {
            slug: "gpt-5-mini",
            name: "GPT-5 Mini",
            isCustom: false,
            supportsAudioInput: false,
            capabilities: emptyCapabilities,
          },
        ],
        installed: cachedCodex.installed,
        version: cachedCodex.version,
        status: cachedCodex.status,
        auth: cachedCodex.auth,
        checkedAt: cachedCodex.checkedAt,
        slashCommands: cachedCodex.slashCommands,
        skills: cachedCodex.skills,
        modelsIncomplete: true,
        message: cachedCodex.message,
      },
    );
  });

  it("keeps Antigravity · LibraOS's cached catalog, which settings do not list", () => {
    const instanceId = ProviderInstanceId.make("libraosAntigravity");
    const driver = ProviderDriverKind.make("antigravity");
    const cached = makeProvider(driver, {
      instanceId,
      models: [{ slug: "gemini-b", name: "Gemini B", isCustom: false, capabilities: null }],
    });
    const fallback = makeProvider(driver, { instanceId, status: "warning", models: [] });

    assert.deepStrictEqual(
      hydrateCachedProvider({ cachedProvider: cached, fallbackProvider: fallback }).models,
      cached.models,
    );
  });

  it("shows a LibraOS Gateway agent only the key's models from its cached catalog", () => {
    const row = (slug: string, isCustom: boolean) =>
      ({ slug, name: slug, isCustom, capabilities: emptyCapabilities }) as const;
    const instanceId = ProviderInstanceId.make("libraosCodex");
    // Cached by an older build: Codex's whole catalog.
    const cachedCodex = makeProvider(CODEX_DRIVER, {
      instanceId,
      models: [row("gpt-6.2-sol", false), row("gpt-6-luna", false), row("gpt-5.5", false)],
    });
    // Settings hold the key's list, before the first probe names its catalog entries.
    const fallbackCodex = makeProvider(CODEX_DRIVER, {
      instanceId,
      models: [row("gpt-6-luna", true), row("gpt-6-astra", true)],
    });

    assert.deepStrictEqual(
      hydrateCachedProvider({ cachedProvider: cachedCodex, fallbackProvider: fallbackCodex })
        .models,
      [row("gpt-6-luna", false), row("gpt-6-astra", true)],
    );
  });
});

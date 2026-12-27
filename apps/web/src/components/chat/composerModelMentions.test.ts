import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it } from "vite-plus/test";

import { deriveProviderInstanceEntries } from "../../providerInstances";
import { matchComposerModelItems } from "./composerModelMentions";

it("describes a gateway model by its family's maker and keeps its id", () => {
  const gateway = ProviderInstanceId.make("gw-abc-claude");
  const models = [
    {
      slug: "gemini/gemini-2.5-pro",
      name: "gemini/gemini-2.5-pro",
      subProvider: "gemini",
      isCustom: true,
      capabilities: {},
    },
  ];
  const instanceEntries = deriveProviderInstanceEntries([
    {
      instanceId: gateway,
      driver: ProviderDriverKind.make("claudeAgent"),
      displayName: "Claude Code · Work GW",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models,
      subProviders: [{ name: "gemini" }],
      slashCommands: [],
      skills: [],
    },
  ]);

  const [item] = matchComposerModelItems({
    instanceEntries,
    modelOptionsByInstance: new Map([[gateway, models]]),
    query: "gemini",
  });
  expect(item).toMatchObject({
    model: "gemini/gemini-2.5-pro",
    label: "Gemini 2.5 Pro",
    description: "Google",
  });
});

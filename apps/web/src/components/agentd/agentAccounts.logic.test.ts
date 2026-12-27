import { LIBRAOS_GATEWAY_INSTANCE_IDS } from "@t3tools/contracts/libraosGateway";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import { agentAccounts } from "./agentAccounts.logic";

const agent = (
  instanceId: string,
  driver: string,
  overrides: Partial<ServerProvider> = {},
): ServerProvider => ({
  instanceId: ProviderInstanceId.make(instanceId),
  driver: ProviderDriverKind.make(driver),
  displayName: instanceId,
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  setup: { canAuthenticate: true, canInstall: true },
  checkedAt: "2026-12-15T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
  ...overrides,
});

describe("agentAccounts", () => {
  it("gives each agent a status and no account name", () => {
    expect(
      agentAccounts(
        [
          agent("claudeAgent", "claudeAgent", {
            auth: { status: "authenticated", email: "ada@example.com" },
          }),
          agent("codex", "codex", { status: "error", auth: { status: "unauthenticated" } }),
          agent("pi", "pi", { auth: { status: "unknown" } }),
        ],
        undefined,
      ),
    ).toEqual([
      { instanceId: "claudeAgent", name: "Claude", state: "signedIn" },
      { instanceId: "codex", name: "Codex", state: "signedOut" },
      { instanceId: "pi", name: "Pi", state: "unknown" },
    ]);
  });

  it("names agents by kind, numbering a kind with several, never by their display name", () => {
    expect(
      agentAccounts(
        [
          agent("codex", "codex"),
          agent("codex_work", "codex", { displayName: "ChatGPT - alice@example.com" }),
          agent("claudeAgent", "claudeAgent", { displayName: "Work" }),
        ],
        undefined,
      ).map(({ name }) => name),
    ).toEqual(["Codex 1", "Codex 2", "Claude"]);
  });

  it("says an agent uses a configured key or endpoint when the snapshot does", () => {
    for (const auth of [
      { status: "authenticated", type: "apiKey", label: "Claude API Key" },
      { status: "authenticated", type: "customEndpoint", endpoint: "https://relay.example" },
      { status: "authenticated", type: "bedrock", label: "Amazon Bedrock" },
      { status: "unknown", endpoint: "https://relay.example" },
    ] as const) {
      expect(
        agentAccounts([agent("claudeAgent", "claudeAgent", { auth })], undefined),
      ).toMatchObject([{ state: "configured" }]);
    }
  });

  it("leaves out Gateway agents and those that are off, missing or offer no in-app sign-in", () => {
    expect(
      agentAccounts(
        [
          agent(LIBRAOS_GATEWAY_INSTANCE_IDS.codex, "codex"),
          agent("off", "codex", { enabled: false }),
          agent("missing", "codex", { installed: false }),
          agent("external", "cursor", { setup: { canAuthenticate: false, canInstall: false } }),
          agent("none", "opencode", { setup: undefined }),
        ],
        undefined,
      ),
    ).toEqual([]);
  });
});

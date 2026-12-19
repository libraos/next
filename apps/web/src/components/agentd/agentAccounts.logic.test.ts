import { agentAccountActions } from "@t3tools/client-runtime/agentd/provider-account";
import {
  LIBRAOS_GATEWAY_INSTANCE_IDS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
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
const nameOf = (provider: ServerProvider) => provider.displayName ?? provider.instanceId;

describe("agentAccounts", () => {
  it("names the account each agent signs in with, and which need sign-in", () => {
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
        nameOf,
      ),
    ).toEqual([
      {
        instanceId: "claudeAgent",
        name: "claudeAgent",
        state: "signedIn",
        email: "ada@example.com",
        configured: false,
        credential: null,
        canSignOut: true,
      },
      {
        instanceId: "codex",
        name: "codex",
        state: "signInRequired",
        email: null,
        configured: false,
        credential: null,
        canSignOut: false,
      },
      {
        instanceId: "pi",
        name: "pi",
        state: "unknown",
        email: null,
        configured: false,
        credential: null,
        canSignOut: false,
      },
    ]);
  });

  it("offers sign-out only where the provider can sign out", () => {
    expect(
      agentAccounts(
        [agent("codex", "codex", { auth: { status: "authenticated", canLogout: false } })],
        undefined,
        nameOf,
      ).map((account) => account.canSignOut),
    ).toEqual([false]);
  });

  // The snapshot Claude reports with ANTHROPIC_API_KEY set: signing out would clear only the CLI's
  // login while the key stays in use (next#635).
  const keyBacked = agent("claudeAgent", "claudeAgent", {
    auth: { status: "authenticated", type: "apiKey", label: "Claude API Key" },
  });

  it("offers no account actions for an agent on a configured key or endpoint", () => {
    expect(agentAccounts([keyBacked], undefined, nameOf)).toMatchObject([
      { state: "signedIn", configured: true, credential: "Claude API Key", canSignOut: false },
    ]);
    // Settings' Account row asks the same: no Change account, no Sign out.
    expect(agentAccountActions(keyBacked)).toEqual({
      configured: true,
      canSignIn: false,
      canSignOut: false,
    });
    for (const auth of [
      {
        status: "authenticated",
        type: "customEndpoint",
        label: "Custom API endpoint",
        endpoint: "https://relay.example",
      },
      { status: "authenticated", type: "bedrock", label: "Amazon Bedrock" },
      { status: "unknown", endpoint: "https://relay.example" },
      // A key set up for the agent beats any sign-in, whatever the CLI says of its login.
      { status: "authenticated", type: "apiKey", canLogout: false },
    ] as const) {
      expect(agentAccountActions(agent("claudeAgent", "claudeAgent", { auth }))).toMatchObject({
        configured: true,
        canSignIn: false,
        canSignOut: false,
      });
    }
  });

  it("keeps the account actions for a key the agent's own sign-in manages", () => {
    // A Console login reads as an API key, and Claude says `claude auth logout` clears it.
    const consoleLogin = agent("claudeAgent", "claudeAgent", {
      auth: { status: "authenticated", type: "apiKey", label: "Claude API Key", canLogout: true },
    });
    expect(agentAccountActions(consoleLogin)).toEqual({
      configured: false,
      canSignIn: true,
      canSignOut: true,
    });
    expect(
      agentAccountActions(
        agent("claudeAgent", "claudeAgent", {
          auth: { status: "authenticated", type: "max", label: "Claude Max Subscription" },
        }),
      ),
    ).toEqual({ configured: false, canSignIn: true, canSignOut: true });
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
        nameOf,
      ),
    ).toEqual([]);
  });
});

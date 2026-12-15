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
        canSignOut: true,
      },
      {
        instanceId: "codex",
        name: "codex",
        state: "signInRequired",
        email: null,
        canSignOut: false,
      },
      { instanceId: "pi", name: "pi", state: "unknown", email: null, canSignOut: false },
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

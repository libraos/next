import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import {
  getOnboardingProviderState,
  resolveOnboardingProviderInstallCommand,
  resolveOnboardingProviderLoginCommand,
} from "./providerReadiness.logic";

const readyCodex: ServerProvider = {
  instanceId: ProviderInstanceId.make("codex"),
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "unknown" },
  checkedAt: "2026-08-23T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
};

const openCode = {
  ...readyCodex,
  instanceId: ProviderInstanceId.make("opencode"),
  driver: ProviderDriverKind.make("opencode"),
};

describe("getOnboardingProviderState", () => {
  it("offers OpenCode sign-in when its CLI reports no usable models, not when probing fails", () => {
    expect(getOnboardingProviderState({ ...openCode, status: "warning" })).toBe("signIn");
    expect(getOnboardingProviderState({ ...openCode, status: "error" })).toBe("attention");
  });
  it("treats authenticated providers as ready only when their provider status is ready", () => {
    expect(getOnboardingProviderState({ ...readyCodex, auth: { status: "authenticated" } })).toBe(
      "ready",
    );
    expect(
      getOnboardingProviderState({
        ...readyCodex,
        auth: { status: "authenticated" },
        status: "error",
      }),
    ).toBe("attention");
    expect(
      getOnboardingProviderState({
        ...readyCodex,
        auth: { status: "authenticated" },
        status: "warning",
      }),
    ).toBe("attention");
  });

  it("offers sign-in only when the server reports an authentication failure", () => {
    expect(
      getOnboardingProviderState({
        ...readyCodex,
        status: "error",
        auth: { status: "unauthenticated" },
      }),
    ).toBe("signIn");
    expect(getOnboardingProviderState({ ...readyCodex, status: "error" })).toBe("attention");
    expect(getOnboardingProviderState({ ...readyCodex, status: "warning" })).toBe("attention");
  });

  it("offers installation only when an enabled provider is missing", () => {
    expect(getOnboardingProviderState({ ...readyCodex, installed: false, status: "error" })).toBe(
      "install",
    );
  });
});

it("installs OpenCode and signs in using the provider instance's binary path", () => {
  expect(resolveOnboardingProviderInstallCommand("opencode", "linux")).toBe(
    "npm install -g opencode-ai",
  );
  expect(resolveOnboardingProviderInstallCommand("opencode", "windows")).toBe(
    "npm.cmd install -g opencode-ai",
  );
  const settings = {
    ...DEFAULT_SERVER_SETTINGS,
    providerInstances: {
      [openCode.instanceId]: {
        driver: openCode.driver,
        config: { binaryPath: "/opt/agents/Open Code" },
      },
    },
  };
  expect(resolveOnboardingProviderLoginCommand(openCode, settings, "linux")).toBe(
    "'/opt/agents/Open Code' auth login",
  );
  expect(
    resolveOnboardingProviderLoginCommand(
      openCode,
      {
        ...settings,
        providerInstances: {
          [openCode.instanceId]: {
            driver: openCode.driver,
            config: { binaryPath: "C:\\Program Files\\OpenCode\\opencode.exe" },
          },
        },
      },
      "windows",
    ),
  ).toBe("& 'C:\\Program Files\\OpenCode\\opencode.exe' auth login");
});

describe("resolveOnboardingProviderLoginCommand", () => {
  it("quotes a Codex path with spaces for PowerShell", () => {
    expect(
      resolveOnboardingProviderLoginCommand(
        readyCodex,
        {
          ...DEFAULT_SERVER_SETTINGS,
          providerInstances: {
            [ProviderInstanceId.make("codex")]: {
              driver: ProviderDriverKind.make("codex"),
              config: {
                binaryPath: "C:\\Program Files\\Codex & Tools\\codex.exe",
              },
            },
          },
        },
        "windows",
      ),
    ).toBe("& 'C:\\Program Files\\Codex & Tools\\codex.exe' login");
  });
});

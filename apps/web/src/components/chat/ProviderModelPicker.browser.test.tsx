import { RegistryContext } from "@effect/atom-react";
import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  ServerConfig,
  type ServerProvider,
} from "@t3tools/contracts";
import { Atom, AtomRegistry } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { serverEnvironment } from "../../state/server";
import { ProviderModelPicker } from "./ProviderModelPicker";

const libraosSignIn = vi.hoisted(() => ({
  current: { plan: false as boolean | null, keyFromSignIn: true as boolean | null },
}));
// agentd reads the LibraOS sign-in; each test says whether its account has a plan allowance and
// whether the Gateway agents' key was made by signing in.
vi.mock("../agentd/useLibraosLimitAccount", () => ({
  useLibraosLimitAccount: () => null,
  useLibraosSignInFacts: () => libraosSignIn.current,
}));
/** The LibraOS account has, or lacks, a plan allowance until the test ends. */
function withLibraosPlan(plan: boolean | null, keyFromSignIn: boolean | null = true): Disposable {
  libraosSignIn.current = { plan, keyFromSignIn };
  return {
    [Symbol.dispose]() {
      libraosSignIn.current = { plan: false, keyFromSignIn: true };
    },
  };
}

// agentd: the LibraOS account in use; null as from a Console without Teams.
const libraosTeam = vi.hoisted(() => ({
  current: null as null | {
    readonly name: string;
    readonly role: "owner" | "viewer";
    readonly canUseModels: boolean;
  },
}));
vi.mock("../../lib/libraosTeamsState", () => ({
  useLibraosTeamAccounts: () => ({ current: libraosTeam.current }),
}));

const environmentId = EnvironmentId.make("picker-test");
const decodeServerConfig = Schema.decodeUnknownSync(ServerConfig);

/** A registry holding this environment's server config, disposed with `stack`. */
function pickerRegistry(
  stack: DisposableStack,
  showOtherAgents: boolean,
  allowedDrivers?: readonly string[],
) {
  const config = decodeServerConfig({
    environment: {
      environmentId,
      label: "Desk",
      platform: { os: "linux", arch: "x64" },
      serverVersion: "1.0.0",
      orchestrationProtocolVersion: 2,
      capabilities: {},
    },
    auth: {
      policy: "loopback-browser",
      bootstrapMethods: ["one-time-token"],
      sessionMethods: ["browser-session-cookie"],
      sessionCookieName: "t3_session",
    },
    cwd: "/workspace",
    keybindingsConfigPath: "/workspace/keybindings.json",
    keybindings: [],
    issues: [],
    providers: [],
    availableEditors: [],
    observability: {
      logsDirectoryPath: "/workspace/logs",
      localTracingEnabled: false,
      otlpTracesEnabled: false,
      otlpMetricsEnabled: false,
    },
    settings: { showOtherAgents },
    ...(allowedDrivers === undefined
      ? {}
      : {
          managedPolicy: {
            organization: "Example Corp",
            lockedSettings: [],
            limits: { providers: { allowedDrivers } },
          },
        }),
  });
  const configAtom = Atom.make<ServerConfig | null>(config);
  const readConfig = serverEnvironment.configValueAtom;
  stack.use(
    vi
      .spyOn(serverEnvironment, "configValueAtom")
      .mockImplementation((id) => (id === environmentId ? configAtom : readConfig(id))),
  );
  return stack.adopt(AtomRegistry.make(), (registry) => registry.dispose());
}

function provider(
  instanceId: string,
  driver: string,
  overrides: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

const hoverChoices = () =>
  [...document.querySelectorAll<HTMLElement>("[data-model-source-choice]")].map(
    (choice) => choice.dataset.modelSourceChoice,
  );

it.each([
  { profile: "fresh", showOtherAgents: false, expected: ["Claude", "Codex"] },
  {
    profile: "managed",
    showOtherAgents: true,
    allowedDrivers: ["cursor"],
    expected: ["Existing Work Agent"],
  },
  {
    profile: "locked to a hidden agent",
    showOtherAgents: false,
    locked: true,
    expected: ["Existing Work Agent"],
  },
])(
  "lists models from the right agents in a $profile profile",
  async ({ showOtherAgents, allowedDrivers, locked, expected }) => {
    using stack = new DisposableStack();
    const registry = pickerRegistry(stack, showOtherAgents, allowedDrivers);
    const entries = deriveProviderInstanceEntries(
      ["claudeAgent", "codex", "cursor"].map((driver) =>
        provider(driver, driver, {
          ...(driver === "cursor" ? { displayName: "Existing Work Agent" } : {}),
          models: [{ slug: "model", name: `${driver} model`, isCustom: false, capabilities: {} }],
        }),
      ),
    );
    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <ProviderModelPicker
          environmentId={environmentId}
          activeInstanceId={ProviderInstanceId.make(locked ? "cursor" : "codex")}
          model="model"
          lockedProvider={locked ? ProviderDriverKind.make("cursor") : null}
          instanceEntries={entries}
          modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
          onInstanceModelChange={vi.fn()}
        />
      </RegistryContext.Provider>,
    );
    await screen
      .getByRole("button", { name: locked ? "cursor model" : "codex model", exact: true })
      .click();
    // Every agent's model has the same id, so they share one row that offers each when pointed at.
    await page.getByRole("option").first().hover();
    await vi.waitFor(() => {
      const sources = [...document.querySelectorAll<HTMLElement>("[data-model-source]")].map(
        (source) => source.dataset.modelSource,
      );
      expect(expected.length > 1 ? hoverChoices() : sources).toEqual(expected);
    });
  },
);

it("names the source of a model that an agent's own sign-in and gateways share", async () => {
  const builtInClaude = ProviderInstanceId.make("claudeAgent");
  const entries = deriveProviderInstanceEntries([
    provider("claudeAgent", "claudeAgent", {
      displayName: "Claude Code",
      auth: { status: "authenticated", label: "Claude Max subscription" },
    }),
    provider("gw-abc-claude", "claudeAgent", { displayName: "Claude Code · Work GW" }),
    provider("gw-abc-codex", "codex", { displayName: "Codex · Work GW" }),
    provider("libraosOpencode", "opencode", { displayName: "OpenCode · LibraOS" }),
  ]);
  const models = [{ slug: "chat-small", name: "chat-small" }];

  function Picker() {
    const [selection, setSelection] = useState({ instanceId: builtInClaude, model: "chat-small" });
    return (
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={selection.instanceId}
        model={selection.model}
        isComposerOwned
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, models]))}
        triggerAriaLabel="Choose model"
        onInstanceModelChange={(instanceId, model) => setSelection({ instanceId, model })}
      />
    );
  }

  await using screen = await render(<Picker />);
  await expect.element(screen.getByText("Claude Max · chat-small", { exact: true })).toBeVisible();
  await screen.getByRole("button", { name: "Choose model" }).click();
  await page.getByRole("option", { name: /chat-small/ }).hover();
  await vi.waitFor(() =>
    expect(hoverChoices().slice(0, 3)).toEqual([
      "Claude Code · Claude Max",
      "Work GW · Claude Code",
      "Work GW · Codex",
    ]),
  );
  const libraosChoice = hoverChoices()[3]!;
  // The choices run past the test viewport's edge, so they are clicked in the page.
  const choose = (name: string) =>
    (page.getByRole("button", { name, exact: true }).element() as HTMLElement).click();
  choose("Work GW · Claude Code");
  // The icon names the agent; the text names whose models these are.
  await expect.element(screen.getByText("Work GW · chat-small", { exact: true })).toBeVisible();
  await screen.getByRole("button", { name: "Choose model" }).click();
  await page.getByRole("option", { name: /chat-small/ }).hover();
  choose(libraosChoice);
  await expect.element(screen.getByText("LibraOS · chat-small", { exact: true })).toBeVisible();
});

it("shows a gateway source whose agent is not installed as needing it, with an install action", async () => {
  using stack = new DisposableStack();
  const registry = pickerRegistry(stack, false);
  const gatewayClaude = ProviderInstanceId.make("gw-abc-claude");
  const gatewayCodex = ProviderInstanceId.make("gw-abc-codex");
  const entries = deriveProviderInstanceEntries([
    provider(gatewayClaude, "claudeAgent", {
      displayName: "Claude Code · Work GW",
      installed: false,
      status: "error",
      auth: { status: "unknown" },
    }),
    provider(gatewayCodex, "codex", { displayName: "Codex · Work GW" }),
  ]);
  const onInstanceModelChange = vi.fn();
  await using screen = await render(
    <RegistryContext.Provider value={registry}>
      <ProviderModelPicker
        environmentId={environmentId}
        activeInstanceId={gatewayCodex}
        model="chat-small"
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={
          new Map([
            [
              gatewayClaude,
              [
                { slug: "chat-small", name: "chat-small" },
                { slug: "claude-only", name: "claude-only" },
              ],
            ],
            [gatewayCodex, [{ slug: "chat-small", name: "chat-small" }]],
          ])
        }
        triggerAriaLabel="Choose model"
        onInstanceModelChange={onInstanceModelChange}
      />
    </RegistryContext.Provider>,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  // A model only the missing agent offers is no row of its own.
  await page.getByRole("option", { name: /chat-small/ }).hover();
  expect(page.getByRole("option", { name: /claude-only/ }).query()).toBeNull();
  await expect
    .element(page.getByRole("button", { name: "Work GW · needs Claude Code", exact: true }))
    .toBeDisabled();
  await page.getByRole("button", { name: "1 setup notice", exact: true }).click();
  await expect
    .element(page.getByText("Work GW needs Claude Code, which is not installed.", { exact: false }))
    .toBeVisible();
  await page.getByRole("button", { name: "Install Claude Code", exact: true }).click();
  await vi.waitFor(() => {
    expect(screen.router?.state.location.pathname).toBe("/welcome");
    expect(screen.router?.state.location.hash).toBe(`agents:${environmentId}`);
  });
  expect(onInstanceModelChange).not.toHaveBeenCalled();
});

it("offers every source of a model shared by four of them when pointed at", async () => {
  const entries = deriveProviderInstanceEntries(
    ["claudeAgent", "codex", "opencode", "extra-codex"].map((id) =>
      provider(id, id === "extra-codex" ? "codex" : id),
    ),
  );
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={ProviderInstanceId.make("claudeAgent")}
      model="shared"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={
        new Map(entries.map((entry) => [entry.instanceId, [{ slug: "shared", name: "shared" }]]))
      }
      triggerAriaLabel="Choose model"
      onInstanceModelChange={vi.fn()}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  await page.getByRole("option", { name: /shared/ }).hover();
  await vi.waitFor(() => expect(hoverChoices()).toHaveLength(4));
});

it("folds setup notices of agents that are not set up into one row the user can open", async () => {
  localStorage.clear();
  using stack = new DisposableStack();
  stack.defer(() => localStorage.clear());
  const registry = pickerRegistry(stack, false);
  const notInstalled = (id: string, message: string) =>
    provider(id, id, {
      installed: false,
      status: "error",
      auth: { status: "unknown" },
      message,
      setup: { canAuthenticate: false, canInstall: true },
    });
  const entries = deriveProviderInstanceEntries([
    provider("opencode", "opencode", {
      models: [{ slug: "chat-small", name: "chat-small", isCustom: false, capabilities: {} }],
    }),
    notInstalled("claudeAgent", "Claude Agent CLI was not found on PATH."),
    notInstalled("codex", "Could not start Codex CLI."),
  ]);
  const onOpenProviderSetup = vi.fn();
  const renderPicker = () => (
    <RegistryContext.Provider value={registry}>
      <ProviderModelPicker
        environmentId={environmentId}
        activeInstanceId={ProviderInstanceId.make("opencode")}
        model="chat-small"
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
        triggerAriaLabel="Choose model"
        onInstanceModelChange={vi.fn()}
        onOpenProviderSetup={onOpenProviderSetup}
      />
    </RegistryContext.Provider>
  );
  {
    await using screen = await render(renderPicker());
    await screen.getByRole("button", { name: "Choose model" }).click();
    await expect.element(page.getByRole("option", { name: /chat-small/ })).toBeVisible();
    const toggle = page.getByRole("button", { name: "2 setup notices", exact: true });
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
    expect(page.getByText("Could not start Codex CLI.").query()).toBeNull();
    await toggle.click();
    await expect.element(page.getByText("Could not start Codex CLI.")).toBeVisible();
    await toggle.click();
    expect(page.getByText("Could not start Codex CLI.").query()).toBeNull();
    await toggle.click();
  }
  // Opened, they stay open on the next open of the picker, with setup one click away.
  await using screen = await render(renderPicker());
  await screen.getByRole("button", { name: "Choose model" }).click();
  await expect.element(page.getByText("Claude Agent CLI was not found on PATH.")).toBeVisible();
  await page.getByRole("button", { name: "Set up Codex", exact: true }).click();
  expect(onOpenProviderSetup).toHaveBeenCalledWith(ProviderInstanceId.make("codex"));
});

it("folds every source but the thread's past two, and keeps one the user opened open", async () => {
  localStorage.clear();
  using stack = new DisposableStack();
  stack.defer(() => localStorage.clear());
  const registry = pickerRegistry(stack, false);
  const entries = deriveProviderInstanceEntries(
    [
      { id: "claudeAgent", driver: "claudeAgent", name: "Claude" },
      { id: "codex", driver: "codex", name: "Codex" },
      { id: "libraosCodex", driver: "codex", name: "Codex · LibraOS" },
    ].map(({ id, driver, name }) =>
      provider(id, driver, {
        displayName: name,
        models: ["a", "b"].map((slug) => ({
          slug: `${id}-${slug}`,
          name: `${id}-${slug}`,
          isCustom: false,
          capabilities: {},
        })),
      }),
    ),
  );
  await using screen = await render(
    <RegistryContext.Provider value={registry}>
      <ProviderModelPicker
        environmentId={environmentId}
        activeInstanceId={ProviderInstanceId.make("codex")}
        model="codex-a"
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
        onInstanceModelChange={vi.fn()}
      />
    </RegistryContext.Provider>,
  );
  const trigger = screen.getByRole("button", { name: "codex-a", exact: true });
  const libraosRow = page.getByRole("option", { name: /^libraosCodex-a/ });
  await trigger.click();
  await expect.element(page.getByRole("option", { name: /^codex-b/ })).toBeVisible();
  await expect.element(libraosRow).not.toBeInTheDocument();
  await page.getByRole("option", { name: "Codex · LibraOS: 2 models" }).click();
  await expect.element(libraosRow).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(libraosRow).not.toBeInTheDocument();

  await trigger.click();
  await expect.element(libraosRow).toBeVisible();
  await expect.element(page.getByRole("option", { name: "Claude: 2 models" })).toBeVisible();
  await page.getByRole("option", { name: "Show fewer Codex · LibraOS models" }).click();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("option", { name: /^codex-b/ })).not.toBeInTheDocument();

  await trigger.click();
  await expect
    .element(page.getByRole("option", { name: "Codex · LibraOS: 2 models" }))
    .toBeVisible();
  await expect.element(libraosRow).not.toBeInTheDocument();
});

it("titles a gateway's model families by maker and picks the model by its raw id", async () => {
  const gateway = ProviderInstanceId.make("gw-abc-claude");
  const models = ["anthropic/claude-sonnet-5", "gemini/gemini-2.5-pro", "Qwen/Qwen4-35B-A3B"].map(
    (slug) => ({
      slug,
      name: slug,
      subProvider: slug.split("/")[0]!,
      isCustom: true,
      capabilities: {},
    }),
  );
  const entries = deriveProviderInstanceEntries([
    provider(gateway, "claudeAgent", {
      displayName: "Claude Code · Work GW",
      models,
      subProviders: ["anthropic", "gemini", "Qwen"].map((name) => ({ name })),
    }),
  ]);
  const onInstanceModelChange = vi.fn();
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={gateway}
      model="Qwen/Qwen4-35B-A3B"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map([[gateway, models]])}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={onInstanceModelChange}
    />,
  );
  const trigger = screen.getByRole("button", { name: "Choose model" });
  await expect.element(trigger).toHaveTextContent("Qwen4-35B-A3B");
  await trigger.click();
  await vi.waitFor(() =>
    expect(
      [...document.querySelectorAll<HTMLElement>('[role="option"][aria-expanded]')].map(
        (section) => section.querySelector(".truncate")?.textContent,
      ),
    ).toEqual(["Anthropic · Work GW", "Google · Work GW", "Qwen · Work GW"]),
  );
  // The thread's family opens, and its rows name the maker the same way.
  await expect
    .element(page.getByRole("option", { name: /Qwen4-35B-A3B/ }).getByText("Qwen", { exact: true }))
    .toBeVisible();

  await page.getByRole("option", { name: /^Google/ }).click();
  const gemini = page.getByRole("option", { name: /Gemini 2\.5 Pro/ });
  await expect.element(gemini.getByText("Google", { exact: true })).toBeVisible();
  await gemini.click();
  expect(onInstanceModelChange).toHaveBeenLastCalledWith(gateway, "gemini/gemini-2.5-pro");
});

it("names a gateway's raw Claude ids so their variants read apart at 420 px (#566)", async () => {
  await page.viewport(420, 800);
  const gateway = ProviderInstanceId.make("gw-abc-claude");
  const ids = [
    "anthropic/claude-opus-4.8",
    "anthropic/claude-opus-4.8-fast",
    "anthropic/claude-sonnet-4-5",
  ];
  const models = ids.map((slug) => ({
    slug,
    name: slug,
    subProvider: "anthropic",
    isCustom: true,
    capabilities: {},
  }));
  const entries = deriveProviderInstanceEntries([
    provider(gateway, "claudeAgent", { displayName: "Claude Code · Work GW", models }),
  ]);
  const onInstanceModelChange = vi.fn();
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={gateway}
      model="anthropic/claude-opus-4.8"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map([[gateway, models]])}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={onInstanceModelChange}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  const names = ["Claude Opus 4.8", "Claude Opus 4.8 Fast", "Claude Sonnet 4.5"];
  for (const [index, name] of names.entries()) {
    // Not followed by another word, so "Claude Opus 4.8" is not "Claude Opus 4.8 Fast".
    const row = page.getByRole("option", {
      name: new RegExp(`^${name.replace(".", "\\.")}(?!\\s*[\\w.])`),
    });
    await expect.element(row).toBeVisible();
    const nameText = row.element().querySelector<HTMLElement>(".truncate");
    expect(nameText?.firstChild?.textContent).toBe(name);
    expect(nameText!.scrollWidth, name).toBeLessThanOrEqual(nameText!.clientWidth);
    // The full id is still there on hover.
    await userEvent.hover(nameText!);
    expect(nameText!.title).toBe(ids[index]);
  }
  await page.getByRole("option", { name: /^Claude Opus 4\.8 Fast/ }).click();
  expect(onInstanceModelChange).toHaveBeenLastCalledWith(gateway, "anthropic/claude-opus-4.8-fast");
});

it("names the LibraOS Gateway on its Claude families and the built-in agent's sign-in (#463)", async () => {
  const builtInClaude = ProviderInstanceId.make("claudeAgent");
  const gatewayClaude = ProviderInstanceId.make("libraosClaude");
  const gatewayModels = [
    { slug: "anthropic/claude-sonnet-5", name: "Claude Sonnet 5", subProvider: "anthropic" },
    { slug: "openai/gpt-6", name: "GPT-6", subProvider: "openai" },
  ].map((model) => ({ ...model, isCustom: true, capabilities: {} }));
  const builtInModels = [
    { slug: "claude-opus-5-5", name: "Claude Opus 5.5", isCustom: false, capabilities: {} },
  ];
  const entries = deriveProviderInstanceEntries([
    {
      instanceId: builtInClaude,
      driver: ProviderDriverKind.make("claudeAgent"),
      displayName: "Claude Code",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated", type: "pro", label: "Claude Pro Subscription" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: builtInModels,
      slashCommands: [],
      skills: [],
    },
    {
      instanceId: gatewayClaude,
      driver: ProviderDriverKind.make("claudeAgent"),
      displayName: "Claude Code · LibraOS",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: {
        status: "authenticated",
        type: "customEndpoint",
        endpoint: "https://api.libraos.com",
      },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: gatewayModels,
      subProviders: [{ name: "anthropic" }, { name: "openai" }],
      slashCommands: [],
      skills: [],
    },
  ]);
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={builtInClaude}
      model="claude-opus-5-5"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={
        new Map([
          [builtInClaude, builtInModels],
          [gatewayClaude, gatewayModels],
        ])
      }
      triggerAriaLabel="Choose model"
      onInstanceModelChange={vi.fn()}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  await vi.waitFor(() =>
    expect(
      [...document.querySelectorAll<HTMLElement>('[role="option"][aria-expanded]')].map(
        (section) => section.querySelector(".truncate")?.textContent,
      ),
    ).toEqual(["Anthropic · LibraOS Gateway", "OpenAI · LibraOS Gateway"]),
  );
  // The badge names the sign-in, so the source beside it does not.
  const opus = page.getByRole("option", { name: /Claude Opus 5\.5/ });
  await expect.element(opus.getByText("Claude Pro", { exact: true })).toBeVisible();
  expect(
    opus.element().querySelector("[data-model-source]")?.getAttribute("data-model-source"),
  ).toBe("Claude Code");
  // The narrow picker cuts the source off; pointing at it names it in full.
  const source = opus.element().querySelector<HTMLElement>("[data-model-source] .truncate");
  expect(source).not.toBeNull();
  await userEvent.hover(source!);
  await vi.waitFor(() => expect(source?.title).toBe("Claude Code"));
  expect(source!.scrollWidth).toBeGreaterThan(source!.clientWidth);
});

it("shows which subscription a model uses, or that it bills per token", async () => {
  const entries = deriveProviderInstanceEntries([
    provider("claudeAgent", "claudeAgent", {
      displayName: "Claude Code",
      auth: { status: "authenticated", type: "team", label: "Claude Team Subscription" },
      models: [{ slug: "team-model", name: "Team model", isCustom: false, capabilities: {} }],
    }),
    provider("codex", "codex", {
      displayName: "Codex",
      auth: { status: "authenticated", type: "chatgpt", label: "ChatGPT" },
      models: [{ slug: "chatgpt-model", name: "ChatGPT model", isCustom: false, capabilities: {} }],
    }),
    provider("codex_work", "codex", {
      displayName: "Codex Work",
      auth: { status: "authenticated", type: "chatgpt" },
      models: [{ slug: "unnamed-model", name: "Unnamed model", isCustom: false, capabilities: {} }],
    }),
    provider("libraosCodex", "codex", {
      displayName: "Codex · LibraOS",
      models: [{ slug: "gateway-model", name: "Gateway model", isCustom: false, capabilities: {} }],
    }),
  ]);
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={ProviderInstanceId.make("claudeAgent")}
      model="team-model"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={vi.fn()}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  const folded = page.getByRole("option", { name: /: \d+ models?$/ });
  while ((await folded.all()).length > 0) await folded.first().click();
  const team = page.getByRole("option", { name: /^Team model/ });
  const gateway = page.getByRole("option", { name: /^Gateway model/ });
  const teamBadge = team.getByText("Claude Team", { exact: true });
  await expect.element(teamBadge).toBeVisible();
  expect(
    team.element().querySelector("[data-model-source]")?.getAttribute("data-model-source"),
  ).toBe("Claude Code");
  await expect
    .element(
      page.getByRole("option", { name: /^ChatGPT model/ }).getByText("ChatGPT", { exact: true }),
    )
    .toBeVisible();
  // A sign-in that names no subscription still says what pays.
  await expect
    .element(
      page
        .getByRole("option", { name: /^Unnamed model/ })
        .getByText("Subscription", { exact: true }),
    )
    .toBeVisible();
  await expect.element(gateway.getByText("Metered")).toBeVisible();
  await teamBadge.hover();
  await expect.element(page.getByText(/billed to your subscription .*Claude Team/i)).toBeVisible();
  await userEvent.unhover(teamBadge);
  await gateway.getByText("Metered").hover();
  await expect
    .element(page.getByText(/billed per token .*charged from your LibraOS credits/i))
    .toBeVisible();
});

const libraosGatewayEndpoint = {
  status: "authenticated",
  type: "customEndpoint",
  endpoint: "https://api.libraos.com",
} as const;

/** The billing badge on each model row of the open picker, by the row's model name. */
const billingBadges = () =>
  Object.fromEntries(
    [...document.querySelectorAll<HTMLElement>("[data-model-billing]")].map((badge) => [
      badge.closest("[role=option]")?.querySelector(".truncate")?.firstChild?.textContent,
      badge.dataset.modelBilling,
    ]),
  );

it("says a LibraOS plan covers the Gateway's agents, and claims none for a key of an agent's own", async () => {
  using _plan = withLibraosPlan(true);
  const entries = deriveProviderInstanceEntries([
    provider("claudeAgent", "claudeAgent", {
      displayName: "Claude Code",
      auth: libraosGatewayEndpoint,
      models: [{ slug: "sent-model", name: "Sent model", isCustom: false, capabilities: {} }],
    }),
    provider("libraosCodex", "codex", {
      displayName: "Codex · LibraOS",
      models: [{ slug: "gateway-model", name: "Gateway model", isCustom: false, capabilities: {} }],
    }),
    provider("gw-acme-claude", "claudeAgent", {
      displayName: "Claude Code · Acme",
      auth: libraosGatewayEndpoint,
      models: [{ slug: "custom-model", name: "Custom model", isCustom: false, capabilities: {} }],
    }),
    provider("codex", "codex", {
      displayName: "Codex",
      auth: { status: "authenticated", type: "apiKey", label: "OpenAI API Key" },
      models: [{ slug: "key-model", name: "Key model", isCustom: false, capabilities: {} }],
    }),
  ]);
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={ProviderInstanceId.make("libraosCodex")}
      model="gateway-model"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={vi.fn()}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  // Opening a folded source moves the rows under it, so each is found again.
  const folded = page.getByRole("option", { name: /: \d+ models?$/ });
  while ((await folded.all()).length > 0) await folded.first().click();
  // The key typed into Claude Code or the custom gateway may be another LibraOS account's.
  await vi.waitFor(() =>
    expect(billingBadges()).toEqual({
      "Gateway model": "plan",
      "Custom model": "gatewayKey",
      "Sent model": "gatewayKey",
      "Key model": "metered",
    }),
  );
  const custom = page.getByRole("option", { name: /^Custom model/ });
  await expect.element(custom.getByText("Plan", { exact: true })).not.toBeInTheDocument();
  await custom.getByText("Gateway", { exact: true }).hover();
  await expect
    .element(
      page.getByText(
        /billed to the LibraOS account that owns this key .*may not be the one you're signed in to/i,
      ),
    )
    .toBeVisible();
  await userEvent.unhover(custom.getByText("Gateway", { exact: true }));
  await page
    .getByRole("option", { name: /^Gateway model/ })
    .getByText("Plan", { exact: true })
    .hover();
  await expect
    .element(
      page.getByText(
        /covered by your LibraOS plan .*uses your plan allowance first, then credits/i,
      ),
    )
    .toBeVisible();
});

it("claims no LibraOS plan for a Gateway key that was pasted, not made by signing in", async () => {
  using _plan = withLibraosPlan(true, false);
  const entries = deriveProviderInstanceEntries([
    provider("libraosCodex", "codex", {
      displayName: "Codex · LibraOS",
      models: [{ slug: "gateway-model", name: "Gateway model", isCustom: false, capabilities: {} }],
    }),
  ]);
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={ProviderInstanceId.make("libraosCodex")}
      model="gateway-model"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={vi.fn()}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  await vi.waitFor(() => expect(billingBadges()).toEqual({ "Gateway model": "gatewayKey" }));
});

// German is "Plan" too; it runs to prove the catalog keeps the badge short. A subscription's
// badge is its product name, the same in every language.
it.each([
  { locale: "en", badge: "Plan", instanceId: "libraosClaude", auth: undefined },
  { locale: "de", badge: "Plan", instanceId: "libraosClaude", auth: undefined },
  {
    locale: "en",
    badge: "Claude Max",
    instanceId: "claudeAgent",
    auth: { status: "authenticated", type: "max", label: "Claude Max Subscription" } as const,
  },
])(
  "keeps model names whole beside the $badge badge at 420 px ($locale)",
  async ({ locale, badge, instanceId, auth }) => {
    using _plan = withLibraosPlan(true);
    await page.viewport(420, 800);
    const names = ["Claude Opus 5.5", "Claude Sonnet 5.5", "Claude Haiku 5.5"];
    const entries = deriveProviderInstanceEntries([
      provider(instanceId, "claudeAgent", {
        displayName: auth ? "Claude Code" : "Claude Code · LibraOS",
        ...(auth ? { auth } : {}),
        models: names.map((name) => ({ slug: name, name, isCustom: false, capabilities: {} })),
      }),
    ]);
    await using screen = await render(
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={ProviderInstanceId.make(instanceId)}
        // The selected row also carries a check mark, so it has the least room.
        model="Claude Sonnet 5.5"
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
        triggerAriaLabel="Choose model"
        onInstanceModelChange={vi.fn()}
      />,
      { locale },
    );
    await screen.getByRole("button", { name: "Choose model" }).click();
    for (const name of names) {
      const row = page.getByRole("option", { name: new RegExp(`^${name}`) });
      await expect.element(row.getByText(badge, { exact: true })).toBeVisible();
      // The badge says its name; the row does not repeat it.
      expect(row.element().textContent?.split(badge).length, name).toBe(2);
      expect(row.element().textContent, name).not.toContain("Included");
      const nameText = [...row.element().querySelectorAll<HTMLElement>(".truncate")].find(
        (element) => element.firstChild?.textContent === name,
      );
      expect(nameText, name).toBeDefined();
      // Whole pixels hide an ellipsis of a fraction of one, so the text is measured as laid out.
      const text = document.createRange();
      text.selectNodeContents(nameText!.firstChild!);
      expect(text.getBoundingClientRect().width, name).toBeLessThanOrEqual(
        nameText!.getBoundingClientRect().width,
      );
    }
  },
);

it("marks a Claude model served by a third-party relay", async () => {
  const entries = deriveProviderInstanceEntries(
    [
      { id: "claudeAgent", endpoint: undefined, slug: "claude-official" },
      { id: "claude_relay", endpoint: "https://relay.example.com", slug: "claude-relay" },
    ].map(({ id, endpoint, slug }) =>
      provider(id, "claudeAgent", {
        displayName: id === "claude_relay" ? "Claude Relay" : "Claude",
        auth: {
          status: "authenticated",
          ...(endpoint ? { type: "customEndpoint", label: "Custom API endpoint", endpoint } : {}),
        },
        models: [{ slug, name: slug, isCustom: false, capabilities: {} }],
      }),
    ),
  );
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={ProviderInstanceId.make("claudeAgent")}
      model="claude-official"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
      onInstanceModelChange={vi.fn()}
    />,
  );
  await screen.getByRole("button", { name: "claude-official", exact: true }).click();
  const relay = page.getByRole("option", { name: /claude-relay/ });
  await expect.element(relay).toBeVisible();
  expect(relay.element().querySelector("[data-model-billing]")).toBeNull();
  const relayBadges = [...document.querySelectorAll<HTMLElement>("[data-model-relay]")].map(
    (badge) => [
      badge.dataset.modelRelay,
      badge.closest("[role=option]")?.textContent?.includes("claude-relay"),
    ],
  );
  expect(relayBadges).toEqual([["relay.example.com", true]]);
});

it("shows LibraOS models as unavailable for a billing-only team, with why and Switch team", async () => {
  libraosTeam.current = { name: "Acme", role: "owner", canUseModels: false };
  using _team = {
    [Symbol.dispose]() {
      libraosTeam.current = null;
    },
  };
  const entries = deriveProviderInstanceEntries([
    provider("libraosCodex", "codex", {
      displayName: "Codex · LibraOS",
      models: [{ slug: "gateway-model", name: "Gateway model", isCustom: false, capabilities: {} }],
    }),
    provider("codex", "codex", {
      displayName: "Codex",
      auth: { status: "authenticated", type: "chatgpt", label: "ChatGPT Pro Subscription" },
      models: [{ slug: "own-model", name: "Own model", isCustom: false, capabilities: {} }],
    }),
  ]);
  const onChange = vi.fn();
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={ProviderInstanceId.make("codex")}
      model="own-model"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={onChange}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  const notice = page.getByTestId("libraos-no-models");
  await expect.element(notice).toBeVisible();
  expect(notice.element().textContent).toContain(
    "Acme is billing only, so LibraOS models aren't available here. Use your own Claude or ChatGPT subscription, or switch to a team where you have a seat.",
  );
  const folded = page.getByRole("option", { name: /: \d+ models?$/ });
  while ((await folded.all()).length > 0) await folded.first().click();
  const gateway = page.getByRole("option", { name: /^Gateway model/ });
  await expect.element(gateway).toHaveAttribute("aria-disabled", "true");
  await gateway.click({ force: true });
  expect(onChange).not.toHaveBeenCalled();
  await notice.getByRole("button", { name: "Switch team" }).click();
  expect(screen.router?.state.location.pathname).toBe("/settings/team");
  expect(screen.router?.state.location.search).toEqual({ view: "all" });
});

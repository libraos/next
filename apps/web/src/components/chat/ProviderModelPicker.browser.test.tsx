import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ServerConfig, type ServerProvider } from "@t3tools/contracts/server";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { type ComponentProps, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { serverEnvironment } from "../../state/server";
import { ComposerPickerFooter } from "./ComposerModelEffort";
import { ProviderModelPicker } from "./ProviderModelPicker";
import { resolveRuntimeModeOption, runtimeModeOptions } from "./runtimeModeConfig";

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

// agentd: whether nobody is signed in to LibraOS on this computer.
const libraosSignedOut = vi.hoisted(() => ({ current: false }));
vi.mock("../agentd/LibraosSignIn", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../agentd/LibraosSignIn")>()),
  useLibraosSignedOut: () => libraosSignedOut.current,
}));

const environmentId = EnvironmentId.make("picker-test");
const decodeServerConfig = Schema.decodeUnknownSync(ServerConfig);

/** A registry holding this environment's server config, disposed with `stack`. */
function pickerRegistry(
  stack: DisposableStack,
  showOtherAgents: boolean,
  allowedDrivers?: readonly string[],
  settings: Record<string, unknown> = {},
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
    settings: { showOtherAgents, ...settings },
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
  // The settings atom reads the config through the runtime's own family, which the spy misses.
  const settingsAtom = Atom.make((get) => get(configAtom)?.settings ?? null);
  const readSettings = serverEnvironment.settingsValueAtom;
  stack.use(
    vi
      .spyOn(serverEnvironment, "settingsValueAtom")
      .mockImplementation((id) => (id === environmentId ? settingsAtom : readSettings(id))),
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

/** The rail's agents, by the key each button carries. */
const railAgents = () =>
  [...document.querySelectorAll<HTMLElement>("[data-model-picker-agent]")].map((button) =>
    button.getAttribute("aria-label"),
  );

/** The maker headings of a gateway's tab, in order. */
const makerHeadings = () =>
  [...document.querySelectorAll<HTMLElement>("[data-model-picker-maker]")].map(
    (heading) => heading.dataset.modelPickerMaker,
  );

/** The model rows on show, by name. */
const rowNames = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '[role="option"]:not([aria-expanded]):not([data-model-picker-maker])',
    ),
  ].map((row) => row.querySelector(".truncate")?.firstChild?.textContent);

it.each([
  {
    profile: "fresh",
    showOtherAgents: false,
    // The LibraOS Gateway leads the rail before anyone signs in to it.
    agents: ["LibraOS Gateway", "Claude", "Codex"],
    tabModels: ["codex model"],
  },
  {
    profile: "managed",
    showOtherAgents: true,
    allowedDrivers: ["cursor"],
    agents: ["Existing Work Agent"],
    tabModels: ["cursor model"],
  },
  {
    profile: "locked to a hidden agent",
    showOtherAgents: false,
    locked: true,
    agents: ["Existing Work Agent"],
    tabModels: ["cursor model"],
  },
])(
  "lists agents and models from the right profile in a $profile profile",
  async ({ showOtherAgents, allowedDrivers, locked, agents, tabModels }) => {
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
    // The rail lists one icon per offered agent (a managed profile allowing none of the Gateway's
    // agents has no Gateway); the open tab lists only its agent's models.
    await vi.waitFor(() => {
      expect(railAgents()).toEqual(agents);
      expect(rowNames()).toEqual(tabModels);
    });
    if (agents.length > 1) {
      await page.getByRole("button", { name: "Claude", exact: true }).click();
      await vi.waitFor(() => expect(rowNames()).toEqual(["claudeAgent model"]));
    }
  },
);

it("offers LibraOS sign-in in the Gateway's tab before anyone signs in", async () => {
  libraosSignedOut.current = true;
  using _signedOut = {
    [Symbol.dispose]() {
      libraosSignedOut.current = false;
    },
  };
  const entries = deriveProviderInstanceEntries([
    provider("codex", "codex", {
      models: [{ slug: "own-model", name: "Own model", isCustom: false, capabilities: {} }],
    }),
  ]);
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={ProviderInstanceId.make("codex")}
      model="own-model"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={vi.fn()}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  // The thread's agent opens; the Gateway waits first in the rail.
  await vi.waitFor(() => expect(rowNames()).toEqual(["Own model"]));
  expect(railAgents()).toEqual(["LibraOS Gateway", "Codex"]);
  // The mark reads at the agents' icons' size, not larger.
  const box = (agent: string) =>
    document
      .querySelector(`[data-model-picker-agent="${agent}"] :is(img, svg)`)!
      .getBoundingClientRect();
  expect(box("libraosGateway").width).toBeCloseTo(box("libraosGateway").height, 1);
  expect(box("libraosGateway").width).toBeLessThan(box("codex").width);
  await page.getByRole("button", { name: "LibraOS Gateway", exact: true }).click();
  await expect.element(page.getByText("This needs a LibraOS account")).toBeVisible();
  // A plan subscriber's turns are not billed to credits.
  await expect
    .element(
      page.getByText(
        "Sign in to use Claude, GPT, Gemini and more through LibraOS Gateway, billed to your LibraOS plan or credits.",
      ),
    )
    .toBeVisible();
  expect(page.getByText("No models found").query()).toBeNull();
});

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
  // The LibraOS Gateway first, then the agents' own sign-ins, then the gateways added by hand.
  await vi.waitFor(() =>
    expect(railAgents()).toEqual(["LibraOS Gateway", "Claude Code", "Work GW"]),
  );
  // The agent's own tab holds only its own sign-in.
  await vi.waitFor(() => expect(rowNames()).toEqual(["chat-small"]));
  expect(hoverChoices()).toEqual([]);
  // A gateway's tab has one row per model; pointing at it offers the agents that run it.
  await page.getByRole("button", { name: "Work GW", exact: true }).click();
  await vi.waitFor(() => expect(rowNames()).toEqual(["chat-small"]));
  await page.getByRole("option", { name: /chat-small/ }).hover();
  await vi.waitFor(() => expect(hoverChoices()).toEqual(["Claude Code", "Codex"]));
  (page.getByRole("button", { name: "Codex", exact: true }).element() as HTMLElement).click();
  // The icon names the agent; the text names whose models these are.
  await expect.element(screen.getByText("Work GW · chat-small", { exact: true })).toBeVisible();
  await screen.getByRole("button", { name: "Choose model" }).click();
  await page.getByRole("button", { name: "LibraOS Gateway", exact: true }).click();
  await page.getByRole("option", { name: /chat-small/ }).click();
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
  await expect.element(page.getByRole("option", { name: /chat-small/ })).toBeVisible();
  expect(page.getByRole("option", { name: /claude-only/ }).query()).toBeNull();
  // The gateway's tab says which of its agents this computer lacks.
  expect(railAgents()).toEqual(["LibraOS Gateway", "Work GW"]);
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

it("offers an agent's sources of a shared model when pointed at, and other agents in the rail", async () => {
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
  // Agents stay apart in the rail, after the LibraOS Gateway; only an agent's own sources merge
  // into its row.
  await vi.waitFor(() => expect(railAgents()).toHaveLength(4));
  expect(railAgents()[0]).toBe("LibraOS Gateway");
  await page.getByRole("button", { name: "Codex", exact: true }).click();
  await page.getByRole("option", { name: /shared/ }).hover();
  await vi.waitFor(() => expect(hoverChoices()).toHaveLength(2));
});

it("folds setup notices of sign-ins that are not set up into one row the user can open", async () => {
  localStorage.clear();
  using stack = new DisposableStack();
  stack.defer(() => localStorage.clear());
  const registry = pickerRegistry(stack, false);
  // An agent's notices show in its own tab, so these are the open agent's other sign-ins.
  const notInstalled = (id: string, displayName: string, message: string) =>
    provider(id, "codex", {
      displayName,
      installed: false,
      status: "error",
      auth: { status: "unknown" },
      message,
      setup: { canAuthenticate: false, canInstall: true },
    });
  const entries = deriveProviderInstanceEntries([
    provider("codex", "codex", {
      models: [{ slug: "chat-small", name: "chat-small", isCustom: false, capabilities: {} }],
    }),
    notInstalled("codex_team", "Codex Team", "Codex CLI was not found on PATH."),
    notInstalled("codex_work", "Codex Work", "Could not start Codex CLI."),
  ]);
  const onOpenProviderSetup = vi.fn();
  const renderPicker = () => (
    <RegistryContext.Provider value={registry}>
      <ProviderModelPicker
        environmentId={environmentId}
        activeInstanceId={ProviderInstanceId.make("codex")}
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
  await expect.element(page.getByText("Codex CLI was not found on PATH.")).toBeVisible();
  await page.getByRole("button", { name: "Set up Codex Work", exact: true }).click();
  expect(onOpenProviderSetup).toHaveBeenCalledWith(ProviderInstanceId.make("codex_work"));
});

it("folds every source but the thread's past two, and keeps one the user opened open", async () => {
  localStorage.clear();
  using stack = new DisposableStack();
  stack.defer(() => localStorage.clear());
  const registry = pickerRegistry(stack, false);
  const entries = deriveProviderInstanceEntries(
    [
      { id: "codex", driver: "codex", name: "Codex" },
      { id: "codex_team", driver: "codex", name: "Codex Team" },
      { id: "codex_work", driver: "codex", name: "Codex Work" },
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
  const teamRow = page.getByRole("option", { name: /^codex_team-a/ });
  await trigger.click();
  await expect.element(page.getByRole("option", { name: /^codex-b/ })).toBeVisible();
  await expect.element(teamRow).not.toBeInTheDocument();
  await page.getByRole("option", { name: "Codex Team: 2 models" }).click();
  await expect.element(teamRow).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(teamRow).not.toBeInTheDocument();

  await trigger.click();
  await expect.element(teamRow).toBeVisible();
  await expect.element(page.getByRole("option", { name: "Codex Work: 2 models" })).toBeVisible();
  await page.getByRole("option", { name: "Show fewer Codex Team models" }).click();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("option", { name: /^codex-b/ })).not.toBeInTheDocument();

  await trigger.click();
  await expect.element(page.getByRole("option", { name: "Codex Team: 2 models" })).toBeVisible();
  await expect.element(teamRow).not.toBeInTheDocument();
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
  // The gateway's tab lists its models under their makers, which the rows then leave out.
  await vi.waitFor(() => expect(makerHeadings()).toEqual(["Anthropic", "Google", "Qwen"]));
  expect(rowNames()).toEqual(["Claude Sonnet 5", "Gemini 2.5 Pro", "Qwen4-35B-A3B"]);
  const gemini = page.getByRole("option", { name: /Gemini 2\.5 Pro/ });
  await expect.element(gemini.getByText("Google", { exact: true })).not.toBeInTheDocument();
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

it("keeps the LibraOS Gateway's models in its own tab, by maker, apart from the built-in sign-in (#463)", async () => {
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
  // Claude Code's tab is its own sign-in alone, so the row needs no source.
  await vi.waitFor(() => expect(rowNames()).toEqual(["Claude Opus 5.5"]));
  const opus = page.getByRole("option", { name: /Claude Opus 5\.5/ });
  expect(opus.element().querySelector("[data-model-source]")).toBeNull();
  // The Gateway's tab lists its models by maker.
  await page.getByRole("button", { name: "LibraOS Gateway", exact: true }).click();
  await vi.waitFor(() => {
    expect(makerHeadings()).toEqual(["Anthropic", "OpenAI"]);
    expect(rowNames()).toEqual(["Claude Sonnet 5", "GPT-6"]);
  });
});

it("runs each LibraOS Gateway model on its maker's agent, one row whichever agents list it", async () => {
  const ownClaude = ProviderInstanceId.make("claudeAgent");
  const named = (slug: string, name: string, subProvider?: string) => ({
    slug,
    name,
    ...(subProvider ? { subProvider } : {}),
    isCustom: true,
    capabilities: {},
  });
  // The slugs gatewaySetup.ts gives each of the Gateway's agents.
  const modelsByInstance = new Map([
    [ownClaude, [named("claude-opus-5-5", "Claude Opus 5.5")]],
    [
      ProviderInstanceId.make("libraosClaude"),
      [
        named("claude-opus-5-5", "Claude Opus 5.5"),
        named("anthropic/claude-opus-5-5", "Claude Opus 5.5", "anthropic"),
        named("openai/gpt-5.5", "GPT-5.5", "openai"),
        named("google/gemini-3-pro", "Gemini 3 Pro", "google"),
      ],
    ],
    [
      ProviderInstanceId.make("libraosCodex"),
      [
        named("gpt-5.5", "GPT-5.5"),
        named("openai/gpt-5.5", "GPT-5.5", "openai"),
        named("anthropic/claude-opus-5-5", "Claude Opus 5.5", "anthropic"),
        named("google/gemini-3-pro", "Gemini 3 Pro", "google"),
      ],
    ],
    ...(["libraosOpencode", "libraosPi"] as const).map(
      (id) =>
        [
          ProviderInstanceId.make(id),
          ["anthropic/claude-opus-5-5", "openai/gpt-5.5", "google/gemini-3-pro"].map((slug, i) =>
            named(
              `libraos/${slug}`,
              ["Claude Opus 5.5", "GPT-5.5", "Gemini 3 Pro"][i]!,
              id === "libraosPi" ? "libraos" : "LibraOS Gateway",
            ),
          ),
        ] as const,
    ),
  ]);
  const entries = deriveProviderInstanceEntries(
    [
      ["claudeAgent", "claudeAgent", "Claude Code"],
      ["libraosClaude", "claudeAgent", "Claude Code · LibraOS"],
      ["libraosCodex", "codex", "Codex · LibraOS"],
      ["libraosOpencode", "opencode", "OpenCode · LibraOS"],
      ["libraosPi", "pi", "Pi · LibraOS"],
    ].map(([id, driver, displayName]) =>
      provider(id!, driver!, {
        displayName: displayName!,
        models: modelsByInstance.get(ProviderInstanceId.make(id!))!,
      }),
    ),
  );
  const onChange = vi.fn();
  function Picker() {
    const [selection, setSelection] = useState({ instanceId: ownClaude, model: "claude-opus-5-5" });
    return (
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={selection.instanceId}
        model={selection.model}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={modelsByInstance}
        triggerAriaLabel="Choose model"
        onInstanceModelChange={(instanceId, model) => {
          onChange(instanceId, model);
          setSelection({ instanceId, model });
        }}
      />
    );
  }
  /** The agent each row runs on, as its icon at the row's end draws it. */
  const rowAgents = () =>
    Object.fromEntries(
      [...document.querySelectorAll<HTMLElement>('[role="option"]')].flatMap((row) => {
        const agent = row.querySelector<HTMLElement>("[data-model-agent]")?.dataset.modelAgent;
        const name = row.querySelector(".truncate")?.firstChild?.textContent;
        return agent && name ? [[name, agent]] : [];
      }),
    );
  await using screen = await render(<Picker />);
  const trigger = screen.getByRole("button", { name: "Choose model" });
  await trigger.click();
  await page.getByRole("button", { name: "LibraOS Gateway", exact: true }).click();
  // One row per model from four agents' listings, under its maker; a thread on Claude Code does
  // not pull GPT or Gemini onto Claude Code.
  await vi.waitFor(() => {
    expect(makerHeadings()).toEqual(["Anthropic", "OpenAI", "Google"]);
    expect(rowNames()).toEqual(["Claude Opus 5.5", "GPT-5.5", "Gemini 3 Pro"]);
  });
  expect(rowAgents()).toEqual({
    "Claude Opus 5.5": "claudeAgent",
    "GPT-5.5": "codex",
    "Gemini 3 Pro": "opencode",
  });
  // Pointing at a row offers every agent that lists it, Pi among them.
  const gemini = page.getByRole("option", { name: /^Gemini 3 Pro/ });
  await gemini.hover();
  const choices = [
    ...gemini.element().querySelectorAll<HTMLElement>("[data-model-source-choice]"),
  ].map((choice) => choice.dataset.modelSourceChoice);
  expect(choices.toSorted()).toEqual(["Claude Code", "Codex", "OpenCode", "Pi"]);
  // On the name, clear of the choices at the row's end.
  await gemini.click({ position: { x: 24, y: 12 } });
  // Each agent keeps its own slug for the request.
  expect(onChange).toHaveBeenLastCalledWith("libraosOpencode", "libraos/google/gemini-3-pro");

  // Picking Claude Code for GPT keeps it there; the other rows stay on their makers' agents.
  await trigger.click();
  const gpt = page.getByRole("option", { name: /^GPT-5\.5/ });
  await gpt.hover();
  await gpt.getByRole("button", { name: "Claude Code", exact: true }).click();
  expect(onChange).toHaveBeenLastCalledWith("libraosClaude", "openai/gpt-5.5");
  await trigger.click();
  await vi.waitFor(() =>
    expect(rowAgents()).toEqual({
      "Claude Opus 5.5": "claudeAgent",
      "GPT-5.5": "claudeAgent",
      "Gemini 3 Pro": "opencode",
    }),
  );
});

it("keeps the popup's edge in place between a short tab and a long one with maker headings", async () => {
  const gatewayModels = [
    ["anthropic/claude-opus-5-5", "Claude Opus 5.5"],
    ["anthropic/claude-sonnet-5-5", "Claude Sonnet 5.5"],
    ["google/gemini-3-pro", "Gemini 3 Pro"],
    ["google/gemini-3-flash", "Gemini 3 Flash"],
  ].map(([slug, name]) => ({
    slug: slug!,
    name: name!,
    subProvider: slug!.split("/")[0]!,
    isCustom: true,
    capabilities: {},
  }));
  const entries = deriveProviderInstanceEntries([
    provider("codex", "codex", {
      models: [{ slug: "own-model", name: "Own model", isCustom: false, capabilities: {} }],
    }),
    provider("libraosClaude", "claudeAgent", {
      displayName: "Claude Code · LibraOS",
      models: gatewayModels,
    }),
  ]);
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={ProviderInstanceId.make("codex")}
      model="own-model"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={vi.fn()}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  await vi.waitFor(() => expect(rowNames()).toEqual(["Own model"]));
  const content = () => document.querySelector<HTMLElement>("[data-model-picker-content]")!;
  // Layout heights: the opening animation scales the popup's box.
  const short = content().offsetHeight;
  await page.getByRole("button", { name: "LibraOS Gateway", exact: true }).click();
  await vi.waitFor(() => expect(makerHeadings()).toEqual(["Anthropic", "Google"]));
  expect(content().offsetHeight).toBe(short);
  // The long tab fits whole, headings counted.
  const last = page.getByRole("option", { name: /^Gemini 3 Flash/ }).element();
  expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    content().getBoundingClientRect().bottom,
  );
  await page.getByRole("button", { name: "Codex", exact: true }).click();
  await vi.waitFor(() => expect(rowNames()).toEqual(["Own model"]));
  expect(content().offsetHeight).toBe(short);
});

it("leads only its own tab with a favorite, since a tab is who pays", async () => {
  using stack = new DisposableStack();
  const registry = pickerRegistry(stack, false, undefined, {
    favorites: [{ provider: "codex", model: "codex-c" }],
  });
  const entries = deriveProviderInstanceEntries(
    [
      ["codex", "codex", ["codex-a", "codex-b", "codex-c"]],
      ["claudeAgent", "claudeAgent", ["claude-a"]],
    ].map(([id, driver, slugs]) =>
      provider(id as string, driver as string, {
        models: (slugs as string[]).map((slug) => ({
          slug,
          name: slug,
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
        activeInstanceId={ProviderInstanceId.make("claudeAgent")}
        model="claude-a"
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
        triggerAriaLabel="Choose model"
        onInstanceModelChange={vi.fn()}
      />
    </RegistryContext.Provider>,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  await vi.waitFor(() => expect(rowNames()).toEqual(["claude-a"]));
  await page.getByRole("button", { name: "Codex", exact: true }).click();
  await vi.waitFor(() => expect(rowNames()).toEqual(["codex-c", "codex-a", "codex-b"]));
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
  // The agent's one subscription pays for everything it lists, so its row says nothing.
  const team = page.getByRole("option", { name: /^Team model/ });
  await expect.element(team).toBeVisible();
  expect(team.element().querySelector("[data-model-billing]")).toBeNull();
  expect(team.element().querySelector("[data-model-source]")).toBeNull();
  // The Codex agent has two sources, so each row says which one pays.
  await page.getByRole("button", { name: "Codex", exact: true }).click();
  const chatgptBadge = page
    .getByRole("option", { name: /^ChatGPT model/ })
    .getByText("ChatGPT", { exact: true });
  await expect.element(chatgptBadge).toBeVisible();
  // A sign-in that names no subscription still says what pays.
  await expect
    .element(
      page
        .getByRole("option", { name: /^Unnamed model/ })
        .getByText("Subscription", { exact: true }),
    )
    .toBeVisible();
  await chatgptBadge.hover();
  await expect.element(page.getByText(/billed to your subscription .*ChatGPT/i)).toBeVisible();
  await userEvent.unhover(chatgptBadge);
  // The Gateway's models are in its own tab, billed per token.
  await page.getByRole("button", { name: "LibraOS Gateway", exact: true }).click();
  const gateway = page.getByRole("option", { name: /^Gateway model/ });
  await expect.element(gateway.getByText("Metered")).toBeVisible();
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
  // Every row of the Gateway's tab says how it is billed.
  await vi.waitFor(() => expect(billingBadges()).toEqual({ "Gateway model": "plan" }));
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
  await page.getByRole("button", { name: "Codex", exact: true }).click();
  await vi.waitFor(() => expect(billingBadges()).toEqual({ "Key model": "metered" }));
  // The key typed into Claude Code or the custom gateway may be another LibraOS account's.
  await page.getByRole("button", { name: "Claude Code", exact: true }).click();
  await vi.waitFor(() => expect(billingBadges()).toEqual({ "Sent model": "gatewayKey" }));
  await page.getByRole("button", { name: "Acme", exact: true }).click();
  await vi.waitFor(() => expect(billingBadges()).toEqual({ "Custom model": "gatewayKey" }));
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
      // A second source in the tab, so each row says which one pays: the Gateway's opencode, or
      // a second sign-in of Claude Code's own.
      provider(auth ? "claude_work" : "libraosOpencode", auth ? "claudeAgent" : "opencode", {
        displayName: auth ? "Claude Work" : "OpenCode · LibraOS",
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
      // The badge says its name; at rest (hover-only source choices aside) the row does not repeat it.
      const atRest = row.element().cloneNode(true) as HTMLElement;
      for (const choice of atRest.querySelectorAll("[data-model-source-choice]")) choice.remove();
      expect(atRest.textContent?.split(badge).length, name).toBe(2);
      expect(atRest.textContent, name).not.toContain("Included");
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
  // The Gateway's tab says why its models cannot be used.
  await expect.element(notice).not.toBeInTheDocument();
  await page.getByRole("button", { name: "LibraOS Gateway", exact: true }).click();
  await expect.element(notice).toBeVisible();
  expect(notice.element().textContent).toContain(
    "Acme is billing only, so LibraOS models aren't available here. Use your own Claude or ChatGPT subscription, or switch to a team where you have a seat.",
  );
  const gateway = page.getByRole("option", { name: /^Gateway model/ });
  await expect.element(gateway).toHaveAttribute("aria-disabled", "true");
  await gateway.click({ force: true });
  expect(onChange).not.toHaveBeenCalled();
  await notice.getByRole("button", { name: "Switch team" }).click();
  expect(screen.router?.state.location.pathname).toBe("/settings/team");
  expect(screen.router?.state.location.search).toEqual({ view: "all" });
});

const gatewayModel = (slug: string, name: string, subProvider?: string) => ({
  slug,
  name,
  ...(subProvider ? { subProvider } : {}),
  isCustom: true,
  capabilities: {},
});

/** The LibraOS Gateway's four agents, each listing Opus, GPT and Gemini as gatewaySetup.ts names them. */
const libraosGatewayAgents = () =>
  deriveProviderInstanceEntries([
    provider("libraosClaude", "claudeAgent", {
      displayName: "Claude Code · LibraOS",
      models: [
        gatewayModel("claude-opus-5-5", "Claude Opus 5.5"),
        gatewayModel("anthropic/claude-opus-5-5", "Claude Opus 5.5", "anthropic"),
        gatewayModel("openai/gpt-5.5", "GPT-5.5", "openai"),
        gatewayModel("google/gemini-3-pro", "Gemini 3 Pro", "google"),
      ],
    }),
    provider("libraosCodex", "codex", {
      displayName: "Codex · LibraOS",
      models: [
        gatewayModel("gpt-5.5", "GPT-5.5"),
        gatewayModel("openai/gpt-5.5", "GPT-5.5", "openai"),
        gatewayModel("anthropic/claude-opus-5-5", "Claude Opus 5.5", "anthropic"),
        gatewayModel("google/gemini-3-pro", "Gemini 3 Pro", "google"),
      ],
    }),
    ...(["opencode", "pi"] as const).map((driver) =>
      provider(driver === "pi" ? "libraosPi" : "libraosOpencode", driver, {
        displayName: `${driver === "pi" ? "Pi" : "OpenCode"} · LibraOS`,
        models: [
          ["anthropic/claude-opus-5-5", "Claude Opus 5.5"],
          ["openai/gpt-5.5", "GPT-5.5"],
          ["google/gemini-3-pro", "Gemini 3 Pro"],
        ].map(([slug, name]) =>
          gatewayModel(`libraos/${slug}`, name!, driver === "pi" ? "libraos" : "LibraOS Gateway"),
        ),
      }),
    ),
  ]);

/** A picker over `entries`, on the first entry's first model unless `props` say otherwise. */
function gatewayPicker(
  entries: ReturnType<typeof deriveProviderInstanceEntries>,
  props: Partial<ComponentProps<typeof ProviderModelPicker>> = {},
) {
  return (
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={entries[0]!.instanceId}
      model={entries[0]!.models[0]!.slug}
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={vi.fn()}
      {...props}
    />
  );
}

/** The viewport `width` px wide until the test ends. */
async function viewportWidth(width: number) {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(width, 800);
  return { [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height) };
}

/** Lets the popup's opening animation finish, which scales what the page draws. */
const animationsSettled = () =>
  Promise.all(
    document
      .getAnimations()
      .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
      .map((animation) => animation.finished.catch(() => undefined)),
  );

const pickerContent = () => document.querySelector<HTMLElement>("[data-model-picker-content]")!;

it.each([1024, 360])(
  "offers each of a gateway model's four agents where the pointer can press it, at %i px",
  async (width) => {
    await using _viewport = await viewportWidth(width);
    const onChange = vi.fn();
    await using _screen = await render(
      gatewayPicker(libraosGatewayAgents(), {
        onInstanceModelChange: onChange,
        footer: (
          <ComposerPickerFooter
            traits={null}
            environmentId={null}
            runtimeMode="full-access"
            runtimeModeOptions={runtimeModeOptions.map((mode) => resolveRuntimeModeOption(mode))}
            onRuntimeModeChange={() => {}}
          />
        ),
      }),
    );
    await page.getByRole("button", { name: "Choose model" }).click();
    const gemini = page.getByRole("option", { name: /^Gemini 3 Pro/ });
    await gemini.hover();
    await animationsSettled();
    const choices = [
      ...gemini.element().querySelectorAll<HTMLElement>("[data-model-source-choice]"),
    ];
    expect(choices.map((choice) => choice.dataset.modelSourceChoice).toSorted()).toEqual([
      "Claude Code",
      "Codex",
      "OpenCode",
      "Pi",
    ]);
    const popup = pickerContent().getBoundingClientRect();
    for (const choice of choices) {
      const box = choice.getBoundingClientRect();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      const agent = choice.dataset.modelSourceChoice;
      // Pressed where it is drawn: not under the star, past the row's end or off the screen.
      expect(choice.contains(document.elementFromPoint(x, y)), agent).toBe(true);
      expect(box.left, agent).toBeGreaterThanOrEqual(popup.left);
      expect(box.right, agent).toBeLessThanOrEqual(Math.min(popup.right, window.innerWidth));
    }
    await gemini.getByRole("button", { name: "Pi", exact: true }).click();
    expect(onChange).toHaveBeenLastCalledWith("libraosPi", "libraos/google/gemini-3-pro");
  },
);

it("offers a company gateway's Claude model only with Claude Code, from its Codex too", async () => {
  // Each agent lists only the models the gateway lets it use (gatewaySetup.ts).
  const entries = deriveProviderInstanceEntries([
    provider("gw-co-claude", "claudeAgent", {
      displayName: "Claude Code · Company gateway",
      models: ["acme/coder-35b", "claude-haiku-5-5"].map((slug) => gatewayModel(slug, slug)),
    }),
    provider("gw-co-codex", "codex", {
      displayName: "Codex · Company gateway",
      models: ["acme/coder-35b", "gpt-9.2-sol"].map((slug) => gatewayModel(slug, slug)),
    }),
  ]);
  const onChange = vi.fn();
  await using _screen = await render(
    gatewayPicker(entries, {
      activeInstanceId: ProviderInstanceId.make("gw-co-codex"),
      model: "gpt-9.2-sol",
      onInstanceModelChange: onChange,
    }),
  );
  const trigger = page.getByRole("button", { name: "Choose model" });
  await trigger.click();
  const choicesOf = async (row: ReturnType<typeof page.getByRole>) => {
    await row.hover();
    await animationsSettled();
    return [...row.element().querySelectorAll<HTMLElement>("[data-model-source-choice]")].map(
      (choice) => choice.dataset.modelSourceChoice,
    );
  };
  expect(
    (await choicesOf(page.getByRole("option", { name: /^acme\/coder-35b/ }))).toSorted(),
  ).toEqual(["Claude Code", "Codex"]);
  const haiku = page.getByRole("option", { name: /^Claude Haiku 5\.5/ });
  expect(await choicesOf(haiku)).not.toContain("Codex");
  await haiku.click();
  expect(onChange).toHaveBeenLastCalledWith("gw-co-claude", "claude-haiku-5-5");
  // Search finds it by the name the row shows, its words in any order.
  for (const query of ["Haiku 5.5", "Claude Haiku", "5.5 haiku"]) {
    await trigger.click();
    await page.getByRole("combobox").fill(query);
    await vi.waitFor(() => expect(rowNames()).toEqual(["Claude Haiku 5.5"]));
    await userEvent.keyboard("{Escape}");
  }
});

it("offers a workspace's gateway without the agents nobody set up there (core#2263)", async () => {
  const signedIn = provider("claudeAgent", "claudeAgent", {
    displayName: "Claude",
    models: [gatewayModel("claude-opus-5-6", "Claude Opus 5.6")],
  });
  const openCode = provider("opencode", "opencode", {
    displayName: "OpenCode",
    auth: { status: "authenticated", anonymous: true },
    models: [gatewayModel("opencode/big-pickle", "Big Pickle")],
  });
  const gateway = provider("gw-workspace-codex", "codex", {
    displayName: "Codex · Company gateway",
    models: [gatewayModel("gpt-9.2-sol", "GPT-9.2 Sol")],
  });
  const search = async (providers: ReadonlyArray<ServerProvider>, found: ReadonlyArray<string>) => {
    await using _screen = await render(
      gatewayPicker(deriveProviderInstanceEntries(providers), {
        activeInstanceId: providers.at(-1)!.instanceId,
        model: providers.at(-1)!.models[0]!.slug,
      }),
    );
    await page.getByRole("button", { name: "Choose model" }).click();
    for (const query of ["Big Pickle", "Claude Opus 5.6"]) {
      await page.getByRole("combobox").fill(query);
      await vi.waitFor(() => expect(rowNames()).toEqual(found.filter((name) => name === query)));
    }
    await userEvent.keyboard("{Escape}");
  };
  await search([openCode, signedIn, gateway], ["Claude Opus 5.6"]);
  // On a person's own computer OpenCode's free models stay on offer.
  await search([openCode, signedIn], ["Big Pickle", "Claude Opus 5.6"]);
});

it("runs a company gateway's bare Claude, GPT and Gemini ids on their maker's agent (core#2138)", async () => {
  // A gateway that holds no model to an agent: every agent lists every model by its bare id.
  const ids = ["claude-haiku-5-5", "gpt-9.2-sol", "gemini-3.8-flash"];
  const names = ["Claude Haiku 5.5", "GPT-9.2 Sol", "Gemini 3.8 Flash"];
  const listed = (prefix = "", subProvider?: string) =>
    ids.map((id, i) => gatewayModel(`${prefix}${id}`, names[i]!, subProvider));
  const agents = [
    provider("gw-co-claude", "claudeAgent", {
      displayName: "Claude Code · Company gateway",
      models: listed(),
    }),
    provider("gw-co-codex", "codex", { displayName: "Codex · Company gateway", models: listed() }),
    provider("gw-co-opencode", "opencode", {
      displayName: "opencode · Company gateway",
      models: listed("gw_co/", "Company gateway"),
    }),
    provider("gw-co-antigravity", "antigravity", {
      displayName: "Antigravity · Company gateway",
      models: listed(),
    }),
  ];
  for (const ticked of [agents, agents.slice(0, 2)]) {
    const onChange = vi.fn();
    await using _screen = await render(
      gatewayPicker(deriveProviderInstanceEntries(ticked), {
        activeInstanceId: ProviderInstanceId.make("gw-co-codex"),
        model: "gpt-9.2-sol",
        onInstanceModelChange: onChange,
      }),
    );
    const trigger = page.getByRole("button", { name: "Choose model" });
    await trigger.click();
    await page.getByRole("option", { name: /^Claude Haiku 5\.5/ }).click();
    expect(onChange).toHaveBeenLastCalledWith("gw-co-claude", "claude-haiku-5-5");
    if (ticked.length < agents.length) continue;
    await trigger.click();
    await page.getByRole("option", { name: /^Gemini 3\.8 Flash/ }).click();
    expect(onChange).toHaveBeenLastCalledWith("gw-co-antigravity", "gemini-3.8-flash");
  }
});

it("keeps a custom gateway's bare and maker-qualified ids apart, each sending its own", async () => {
  const entries = deriveProviderInstanceEntries([
    provider("gw-acme-codex", "codex", {
      displayName: "Codex · Acme",
      models: [
        gatewayModel("gpt-4o", "Internal Route"),
        gatewayModel("openai/gpt-4o", "OpenAI Route"),
      ],
    }),
    // opencode's transport prefix names the same two routes.
    provider("gw-acme-opencode", "opencode", {
      displayName: "OpenCode · Acme",
      models: [
        gatewayModel("gw_acme/gpt-4o", "Internal Route", "Acme"),
        gatewayModel("gw_acme/openai/gpt-4o", "OpenAI Route", "Acme"),
      ],
    }),
  ]);
  const onChange = vi.fn();
  await using _screen = await render(
    gatewayPicker(entries, {
      activeInstanceId: ProviderInstanceId.make("gw-acme-codex"),
      model: "gpt-4o",
      onInstanceModelChange: onChange,
    }),
  );
  const trigger = page.getByRole("button", { name: "Choose model" });
  await trigger.click();
  await vi.waitFor(() => expect(rowNames()).toEqual(["Internal Route", "OpenAI Route"]));
  expect(makerHeadings()).toEqual(["OpenAI"]);
  await page.getByRole("option", { name: /^OpenAI Route/ }).click();
  expect(onChange).toHaveBeenLastCalledWith("gw-acme-codex", "openai/gpt-4o");
  await trigger.click();
  await page.getByRole("option", { name: /^Internal Route/ }).click();
  expect(onChange).toHaveBeenLastCalledWith("gw-acme-codex", "gpt-4o");
});

it("lists a bare LibraOS id two agents offer once, under no maker the catalog does not name", async () => {
  const entries = deriveProviderInstanceEntries([
    provider("libraosClaude", "claudeAgent", {
      displayName: "Claude Code · LibraOS",
      models: [gatewayModel("chat-small", "Chat Small")],
    }),
    provider("libraosCodex", "codex", {
      displayName: "Codex · LibraOS",
      models: [gatewayModel("chat-small", "Chat Small")],
    }),
  ]);
  await using _screen = await render(gatewayPicker(entries));
  await page.getByRole("button", { name: "Choose model" }).click();
  await vi.waitFor(() => expect(rowNames()).toEqual(["Chat Small"]));
  expect(makerHeadings()).toEqual([]);
});

it("keeps a gateway model starred on one agent a favorite whichever agent runs it", async () => {
  using stack = new DisposableStack();
  const registry = pickerRegistry(stack, false, undefined, {
    favorites: [{ provider: "libraosClaude", model: "openai/gpt-5.5" }],
  });
  // The thread is on Opus, so GPT-5.5 runs on Codex, its maker's agent.
  await using _screen = await render(
    <RegistryContext.Provider value={registry}>
      {gatewayPicker(libraosGatewayAgents(), { environmentId })}
    </RegistryContext.Provider>,
  );
  await page.getByRole("button", { name: "Choose model" }).click();
  await vi.waitFor(() =>
    expect(rowNames()).toEqual(["GPT-5.5", "Claude Opus 5.5", "Gemini 3 Pro"]),
  );
  const gpt = page.getByRole("option", { name: /^GPT-5\.5/ });
  expect(gpt.element().querySelector("[data-model-agent]")?.getAttribute("data-model-agent")).toBe(
    "codex",
  );
  await gpt.hover();
  await expect.element(gpt.getByRole("button", { name: "Remove from favorites" })).toBeVisible();
});

it("finds a gateway model by the agent a search names, and runs it there", async () => {
  const onChange = vi.fn();
  await using _screen = await render(
    gatewayPicker(libraosGatewayAgents(), { onInstanceModelChange: onChange }),
  );
  const trigger = page.getByRole("button", { name: "Choose model" });
  await trigger.click();
  await vi.waitFor(() => expect(rowNames()).toContain("Gemini 3 Pro"));
  for (const [query, instanceId, slug] of [
    ["OpenCode Gemini", "libraosOpencode", "libraos/google/gemini-3-pro"],
    ["Pi Gemini", "libraosPi", "libraos/google/gemini-3-pro"],
    ["Claude Code Gemini", "libraosClaude", "google/gemini-3-pro"],
  ] as const) {
    await page.getByRole("combobox").fill(query);
    await vi.waitFor(() => expect(rowNames()).toEqual(["Gemini 3 Pro"]));
    const gemini = page.getByRole("option", { name: /^Gemini 3 Pro/ });
    // Its maker, not the gateway opencode and Pi name as theirs.
    await expect.element(gemini.getByText("Google", { exact: true })).toBeVisible();
    await gemini.click();
    expect(onChange).toHaveBeenLastCalledWith(instanceId, slug);
    await trigger.click();
  }
});

it("runs a search naming Claude Code whole on Claude Code, not on Codex", async () => {
  const onChange = vi.fn();
  await using _screen = await render(
    gatewayPicker(libraosGatewayAgents(), { onInstanceModelChange: onChange }),
  );
  await page.getByRole("button", { name: "Choose model" }).click();
  await page.getByRole("combobox").fill("Claude Code Opus");
  await vi.waitFor(() => expect(rowNames()[0]).toBe("Claude Opus 5.5"));
  await page.getByRole("option", { name: /^Claude Opus 5\.5/ }).click();
  expect(onChange).toHaveBeenCalledExactlyOnceWith("libraosClaude", "claude-opus-5-5");
});

it.each([
  ["en", 1024],
  ["de", 360],
  ["en", 360],
] as const)(
  "opens the Gateway's tab with the sign-in whole, at the same edge (%s, %i px)",
  async (locale, width) => {
    await using _viewport = await viewportWidth(width);
    libraosSignedOut.current = true;
    using _signedOut = {
      [Symbol.dispose]() {
        libraosSignedOut.current = false;
      },
    };
    const entries = deriveProviderInstanceEntries([
      provider("codex", "codex", { models: [gatewayModel("own", "Own")] }),
    ]);
    await using _screen = await render(gatewayPicker(entries), { locale });
    await page.getByRole("button", { name: "Choose model" }).click();
    await vi.waitFor(() => expect(rowNames()).toEqual(["Own"]));
    const height = pickerContent().offsetHeight;
    await page.getByRole("button", { name: "LibraOS Gateway", exact: true }).click();
    const signIn = document.querySelector<HTMLElement>("[data-libraos-account-needed] button")!;
    await expect.element(signIn).toBeVisible();
    await animationsSettled();
    expect(pickerContent().offsetHeight).toBe(height);
    expect(signIn.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      pickerContent().getBoundingClientRect().bottom,
    );
  },
);

const emptyFooter = () => (
  <ComposerPickerFooter
    traits={null}
    environmentId={null}
    runtimeMode="full-access"
    runtimeModeOptions={runtimeModeOptions.map((mode) => resolveRuntimeModeOption(mode))}
    onRuntimeModeChange={() => {}}
  />
);

/** Whether the pointer at the middle of `element` lands on it, not on whatever covers or clips it. */
const pressable = (element: Element) => {
  const box = element.getBoundingClientRect();
  return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
};

it.each([
  ["claude-opus-5-5", true],
  // The Gateway's name, which every one of its agents carries, names none of them.
  ["LibraOS claude-opus-5-5", true],
  ["LibraOS Opus", true],
  ["Codex claude-opus-5-5", true],
  // Named whole, the missing agent is what the search asks for.
  ["Claude Code claude-opus-5-5", false],
  ["Claude Code Opus", false],
] as const)(
  "searching %s on a computer without Claude Code runs on Codex unless it names Claude Code: %s",
  async (query, onCodex) => {
    const entries = deriveProviderInstanceEntries([
      provider("libraosClaude", "claudeAgent", {
        displayName: "Claude Code · LibraOS",
        installed: false,
        status: "error",
        auth: { status: "unknown" },
        models: [
          gatewayModel("claude-opus-5-5", "Claude Opus 5.5"),
          gatewayModel("anthropic/claude-opus-5-5", "Claude Opus 5.5", "anthropic"),
        ],
      }),
      provider("libraosCodex", "codex", {
        displayName: "Codex · LibraOS",
        models: [gatewayModel("anthropic/claude-opus-5-5", "Claude Opus 5.5", "anthropic")],
      }),
    ]);
    const onChange = vi.fn();
    await using _screen = await render(
      gatewayPicker(entries, {
        activeInstanceId: entries[1]!.instanceId,
        model: "anthropic/claude-opus-5-5",
        onInstanceModelChange: onChange,
      }),
    );
    await page.getByRole("button", { name: "Choose model" }).click();
    await page.getByRole("combobox").fill(query);
    await vi.waitFor(() => expect(rowNames()).toEqual(["Claude Opus 5.5"]));
    expect(page.getByRole("option").element().getAttribute("aria-disabled") === "true").toBe(
      !onCodex,
    );
    await userEvent.keyboard("{Enter}");
    if (onCodex) {
      expect(onChange).toHaveBeenCalledExactlyOnceWith("libraosCodex", "anthropic/claude-opus-5-5");
    } else {
      expect(onChange).not.toHaveBeenCalled();
    }
  },
);

it.each([
  ["agent", "libraosClaude", "openai/gpt-5.5"],
  ["name", "libraosCodex", "gpt-5.5"],
] as const)(
  "adds a gateway model to the models chosen with Shift and its %s",
  async (target, instanceId, slug) => {
    const onChange = vi.fn();
    const onToggle = vi.fn();
    await using _screen = await render(
      gatewayPicker(libraosGatewayAgents(), {
        footer: emptyFooter(),
        selectedModels: [
          { instanceId: ProviderInstanceId.make("libraosClaude"), model: "claude-opus-5-5" },
          {
            instanceId: ProviderInstanceId.make("libraosOpencode"),
            model: "libraos/google/gemini-3-pro",
          },
        ],
        onInstanceModelChange: onChange,
        onToggleModel: onToggle,
      }),
    );
    await page.getByRole("button", { name: "Choose model" }).click();
    const gpt = page.getByRole("option", { name: /^GPT-5\.5/ });
    await gpt.hover();
    await userEvent.keyboard("{Shift>}");
    try {
      if (target === "agent") {
        await gpt.getByRole("button", { name: "Claude Code", exact: true }).click();
      } else {
        await gpt.click({ position: { x: 16, y: 16 } });
      }
    } finally {
      await userEvent.keyboard("{/Shift}");
    }
    expect(onChange).not.toHaveBeenCalled();
    expect(onToggle).toHaveBeenCalledExactlyOnceWith(instanceId, slug);
  },
);

it("keeps a model chosen on another of a gateway's agents shown there, before and after a search", async () => {
  await using _screen = await render(
    gatewayPicker(libraosGatewayAgents(), {
      footer: emptyFooter(),
      selectedModels: [
        { instanceId: ProviderInstanceId.make("libraosClaude"), model: "claude-opus-5-5" },
        { instanceId: ProviderInstanceId.make("libraosPi"), model: "libraos/google/gemini-3-pro" },
      ],
      onToggleModel: vi.fn(),
    }),
  );
  await page.getByRole("button", { name: "Choose model" }).click();
  const gemini = page.getByRole("option", { name: /^Gemini 3 Pro/ });
  const agent = () =>
    gemini.element().querySelector("[data-model-agent]")?.getAttribute("data-model-agent");
  await expect.element(gemini).toHaveAttribute("aria-selected", "true");
  expect(agent()).toBe("pi");
  await page.getByRole("combobox").fill("Pi Gemini");
  await vi.waitFor(() => expect(rowNames()).toEqual(["Gemini 3 Pro"]));
  await expect.element(gemini).toHaveAttribute("aria-selected", "true");
  await page.getByRole("combobox").fill("");
  await vi.waitFor(() => expect(rowNames()).toHaveLength(3));
  await expect.element(gemini).toHaveAttribute("aria-selected", "true");
  expect(agent()).toBe("pi");
});

it.each([true, false])(
  "leaves an agent's runnable model in view under two sign-ins' update notices (footer: %s)",
  async (withFooter) => {
    await using _viewport = await viewportWidth(1024);
    const updateRequiredModels = [
      ["opus-5-5", "Opus 5.5", 280],
      ["sonnet-5-5", "Sonnet 5.5", 284],
      ["fable-5-2", "Fable 5.2", 321],
      ["haiku-5-5", "Haiku 5.5", 293],
    ].map(([id, label, version]) => ({
      slug: `claude-${id}`,
      name: `Claude ${label}`,
      minVersion: `2.1.${version}`,
    }));
    const entries = deriveProviderInstanceEntries(
      ["claudeAgent", "claude-work"].map((id, index) =>
        provider(id, "claudeAgent", {
          version: "2.1.273",
          displayName: index ? "Claude Work" : "Claude Code",
          models: [{ ...gatewayModel("claude-opus-4-8", "Claude Opus 4.8"), isLegacy: true }],
          updateRequiredModels,
        }),
      ),
    );
    await using _screen = await render(
      gatewayPicker(entries, withFooter ? { footer: emptyFooter() } : {}),
    );
    await page.getByRole("button", { name: "Choose model" }).click();
    await vi.waitFor(() =>
      expect(document.querySelectorAll("[data-model-update-required]")).toHaveLength(8),
    );
    await animationsSettled();
    expect(pressable(page.getByRole("option", { name: /^Claude Opus 4\.8/ }).element())).toBe(true);
  },
);

it.each([
  ["antigravity", true],
  ["codex", true],
  ["kiro", false],
])("offers LibraOS sign-in under a profile that allows only %s: %s", async (driver, offered) => {
  using stack = new DisposableStack();
  const registry = pickerRegistry(stack, true, [driver]);
  libraosSignedOut.current = true;
  stack.defer(() => {
    libraosSignedOut.current = false;
  });
  const entries = deriveProviderInstanceEntries([
    provider(driver, driver, { models: [gatewayModel("my-model", "Personal model")] }),
  ]);
  await using _screen = await render(
    <RegistryContext.Provider value={registry}>
      {gatewayPicker(entries, { environmentId })}
    </RegistryContext.Provider>,
  );
  await page.getByRole("button", { name: "Choose model" }).click();
  await vi.waitFor(() => expect(rowNames()).toEqual(["Personal model"]));
  expect(railAgents().includes("LibraOS Gateway")).toBe(offered);
  if (!offered) return;
  await page.getByRole("button", { name: "LibraOS Gateway", exact: true }).click();
  await expect.element(page.getByText("This needs a LibraOS account")).toBeVisible();
});

it.each([false, true])(
  "disables a gateway agent a model is blocked on, says why where it is pressed, and picks nothing (docked: %s)",
  async (docked) => {
    await using _viewport = await viewportWidth(1024);
    const reason = "This model is unavailable on Office.";
    const onChange = vi.fn();
    await using _screen = await render(
      gatewayPicker(libraosGatewayAgents(), {
        ...(docked ? { footer: emptyFooter() } : {}),
        onInstanceModelChange: onChange,
        getModelDisabledReason: (instanceId) => (instanceId === "libraosPi" ? reason : null),
      }),
    );
    await page.getByRole("button", { name: "Choose model" }).click();
    const gemini = page.getByRole("option", { name: /^Gemini 3 Pro/ });
    await gemini.hover();
    await animationsSettled();
    const pi = gemini.getByRole("button", { name: "Pi", exact: true });
    await expect.element(pi).toBeDisabled();
    // Pressed where it is drawn: the disabled button takes no pointer, so what lies under it does.
    const box = pi.element().getBoundingClientRect();
    const row = gemini.element().getBoundingClientRect();
    const position = { x: box.x + box.width / 2 - row.x, y: box.y + box.height / 2 - row.y };
    await gemini.click({ position });
    expect(onChange).not.toHaveBeenCalled();
    await gemini.hover({ position: { x: 16, y: row.height / 2 } });
    await gemini.hover({ position });
    await expect.element(page.getByText(reason, { exact: true })).toBeVisible();
  },
);

it.each([
  { blocked: ["libraosOpencode"], runsOn: "libraosPi" },
  { blocked: ["libraosOpencode", "libraosPi", "libraosCodex", "libraosClaude"], runsOn: null },
] as const)(
  "runs a gateway model where no selected environment blocks it, or says why ($runsOn)",
  async ({ blocked, runsOn }) => {
    const reason = "This model is unavailable on Office.";
    const onChange = vi.fn();
    await using _screen = await render(
      gatewayPicker(libraosGatewayAgents(), {
        onInstanceModelChange: onChange,
        getModelDisabledReason: (instanceId, slug) =>
          (blocked as readonly string[]).includes(instanceId) && slug.includes("gemini")
            ? reason
            : null,
      }),
    );
    await page.getByRole("button", { name: "Choose model" }).click();
    const gemini = page.getByRole("option", { name: /^Gemini 3 Pro/ });
    // OpenCode runs Google's models first; blocked, the next agent the row can be picked on does.
    await vi.waitFor(() =>
      expect(
        gemini.element().querySelector("[data-model-agent]")?.getAttribute("data-model-agent"),
      ).toBe(runsOn === null ? "opencode" : "pi"),
    );
    await page.getByRole("combobox").fill("Gemini 3 Pro");
    await vi.waitFor(() => expect(rowNames()).toEqual(["Gemini 3 Pro"]));
    await userEvent.keyboard("{Enter}");
    if (runsOn === null) {
      expect(gemini.element().getAttribute("aria-disabled")).toBe("true");
      expect(onChange).not.toHaveBeenCalled();
    } else {
      expect(onChange).toHaveBeenCalledExactlyOnceWith(runsOn, "libraos/google/gemini-3-pro");
    }
  },
);

it.each([
  [1024, 4],
  [360, 4],
  [360, 2],
])(
  "offers each personal sign-in of a model where the pointer can press it, at %i px with %i",
  async (width, count) => {
    await using _viewport = await viewportWidth(width);
    const names = [
      "Main Codex account",
      "Work Codex account",
      "Research Codex account",
      "Weekend Codex account",
    ].slice(0, count);
    const entries = deriveProviderInstanceEntries(
      names.map((name, index) =>
        provider(index ? `codex_${index}` : "codex", "codex", {
          displayName: name,
          models: [gatewayModel("gpt-5.5", "GPT-5.5")],
          auth: { status: "authenticated", type: "chatgpt", label: "ChatGPT" },
        }),
      ),
    );
    const onChange = vi.fn();
    await using _screen = await render(
      gatewayPicker(entries, { footer: emptyFooter(), onInstanceModelChange: onChange }),
    );
    await page.getByRole("button", { name: "Choose model" }).click();
    const gpt = page.getByRole("option", { name: /^GPT-5\.5/ });
    await gpt.hover();
    await animationsSettled();
    const choices = [...gpt.element().querySelectorAll<HTMLElement>("[data-model-source-choice]")];
    expect(choices.map((choice) => choice.dataset.modelSourceChoice)).toEqual(names);
    const popup = pickerContent().getBoundingClientRect();
    for (const choice of choices) {
      const box = choice.getBoundingClientRect();
      const name = choice.dataset.modelSourceChoice;
      expect(pressable(choice), name).toBe(true);
      expect(box.right, name).toBeLessThanOrEqual(Math.min(popup.right, window.innerWidth));
    }
    await gpt.getByRole("button", { name: names.at(-1)!, exact: true }).click();
    expect(onChange).toHaveBeenLastCalledWith(entries.at(-1)!.instanceId, "gpt-5.5");
  },
);

it("keeps a custom Codex gateway's id that starts with the gateway's own prefix as given", async () => {
  const entries = deriveProviderInstanceEntries([
    provider("gw-abc12345-codex", "codex", {
      displayName: "Codex · Team",
      models: [
        gatewayModel("chat-small", "Direct"),
        gatewayModel("gw_abc12345/chat-small", "Nested"),
      ],
    }),
  ]);
  const onChange = vi.fn();
  await using _screen = await render(gatewayPicker(entries, { onInstanceModelChange: onChange }));
  const trigger = page.getByRole("button", { name: "Choose model" });
  await trigger.click();
  await vi.waitFor(() => expect(rowNames()).toEqual(["Direct", "Nested"]));
  await page.getByRole("option", { name: /^Direct/ }).click();
  expect(onChange).toHaveBeenLastCalledWith("gw-abc12345-codex", "chat-small");
  await trigger.click();
  await page.getByRole("combobox").fill("Nested");
  await vi.waitFor(() => expect(rowNames()).toEqual(["Nested"]));
  await page.getByRole("option", { name: /^Nested/ }).click();
  expect(onChange).toHaveBeenLastCalledWith("gw-abc12345-codex", "gw_abc12345/chat-small");
});

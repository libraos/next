<<<<<<< HEAD
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
  type ServerProvider,
  type ServerProviderModel,
} from "@t3tools/contracts";
=======
import type { ProviderOptionSelection } from "@t3tools/contracts/model";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderModel } from "@t3tools/contracts/server";
>>>>>>> upstream/main
import { createModelCapabilities } from "@t3tools/shared/model";
import { useState } from "react";
import { createPortal } from "react-dom";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { act, render } from "../../../test/render";
import { OwnerWindowContext } from "../../lib/ownerWindow";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { PortalContainerContext } from "../ui/portal-container";
import { ComposerPickerFooter, describeComposerEffort } from "./ComposerModelEffort";
import { ProviderModelPicker } from "./ProviderModelPicker";
import { resolveRuntimeModeOption, runtimeModeOptions } from "./runtimeModeConfig";
import { readPromptUltrathink, type TraitsSelectionInput } from "./TraitsPicker";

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

// Shaped like Devin over ACP: its session mode comes first, and its reasoning id is its own.
const models: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "fusion",
    name: "Fusion (Claude Opus 5.5 Medium + SWE-2 High)",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "mode",
          label: "Session Mode",
          type: "select",
          currentValue: "bypass",
          options: [
            { id: "code", label: "Code" },
            { id: "plan", label: "Plan" },
            { id: "bypass", label: "Bypass Permissions" },
          ],
        },
        {
          id: "thought_level",
          label: "Thinking",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High" },
          ],
        },
        {
          id: "speed",
          label: "Speed",
          type: "select",
          currentValue: "standard",
          options: [
            { id: "standard", label: "Standard" },
            { id: "fast", label: "Fast" },
          ],
        },
        { id: "auto_approve", label: "Auto-approve tools", type: "boolean", currentValue: false },
      ],
    }),
  },
];

function traitsInput(
  modelOptions: ReadonlyArray<ProviderOptionSelection>,
  onModelOptionsChange: (next: ReadonlyArray<ProviderOptionSelection> | undefined) => void,
): TraitsSelectionInput {
  return {
    provider: ProviderDriverKind.make("acpRegistry"),
    instanceId: ProviderInstanceId.make("devin"),
    models,
    model: "fusion",
    modelOptions,
    onModelOptionsChange,
  };
}

function Footer() {
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  const traits = traitsInput(options, (next) => setOptions(next ?? []));
  return (
    <>
      <ComposerPickerFooter
        traits={traits}
        environmentId={null}
        runtimeMode="full-access"
        runtimeModeOptions={[]}
        onRuntimeModeChange={() => {}}
      />
      <p role="status">{describeComposerEffort(traits, "bars", "sm").suffix}</p>
      <p role="note">{describeComposerEffort(traits, "label", "sm").suffix}</p>
    </>
  );
}

it("slides an agent's reasoning and keeps its other options as chips", async () => {
  await using screen = await render(<Footer />, { router: false }); // no routes involved
  const status = screen.getByRole("status");
  expect(status.element().querySelector("[data-composer-effort-glyph]")).not.toBeNull();
  await expect.element(status).toHaveTextContent("");
  await expect.element(screen.getByRole("note")).toHaveTextContent("Med");

  const slider = screen.getByRole("slider", { name: "Thinking" });
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Med");
  await expect.element(slider).toHaveAttribute("aria-valuemax", "2");
  await userEvent.click(slider);
  await userEvent.keyboard("{End}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  await expect.element(screen.getByRole("note")).toHaveTextContent("High");
  await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Low");

  const autoApprove = screen.getByRole("button", { name: "Auto-approve tools" });
  await expect.element(autoApprove).toHaveAttribute("aria-pressed", "false");
  await userEvent.click(autoApprove);
  await expect.element(autoApprove).toHaveAttribute("aria-pressed", "true");

  await expect.element(screen.getByRole("button", { name: "Speed: Standard" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Session Mode: Bypass Permissions" }));
  await userEvent.click(page.getByRole("menuitemradio", { name: "Plan" }));
  await expect
    .element(screen.getByRole("button", { name: "Session Mode: Plan" }))
    .toBeInTheDocument();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
});

it("moves the effort level with arrow keys in a thread pop-out", async () => {
  const popoutWindow = window.open("about:blank", "", "popup,width=480,height=320");
  if (popoutWindow === null) throw new Error("expected pop-out window to open");
  using _popout = { [Symbol.dispose]: () => popoutWindow.close() };
  await using _screen = await render(
    createPortal(
      <OwnerWindowContext value={popoutWindow}>
        <PortalContainerContext value={popoutWindow.document.body}>
          <Footer />
        </PortalContainerContext>
      </OwnerWindowContext>,
      popoutWindow.document.body,
    ),
    { router: false },
  );

  const slider = popoutWindow.document.querySelector<HTMLElement>('[role="slider"]');
  if (slider === null) throw new Error("expected the effort slider");
  slider.focus();
  expect(popoutWindow.document.activeElement).toBe(slider);

  const press = (key: string) =>
    act(async () => {
      const PopoutKeyboardEvent = (popoutWindow as typeof window).KeyboardEvent;
      popoutWindow.document.activeElement?.dispatchEvent(
        new PopoutKeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    });

  await press("ArrowRight");
  expect(slider.getAttribute("aria-valuetext")).toBe("High");
  expect(popoutWindow.document.activeElement).toBe(slider);

  await press("ArrowLeft");
  await press("ArrowLeft");
  expect(slider.getAttribute("aria-valuetext")).toBe("Low");
  expect(popoutWindow.document.activeElement).toBe(slider);
});

const speedModel: ServerProviderModel = {
  slug: "claude-opus-5-5",
  name: "Claude Opus 5.5",
  isCustom: false,
  capabilities: createModelCapabilities({
    optionDescriptors: [
      { id: "fastMode", label: "Fast Mode", type: "boolean" },
      { id: "ultracode", label: "Ultracode", type: "boolean" },
    ],
  }),
};

function renderSpeedFooter(provider: Pick<ServerProvider, "instanceId" | "auth">) {
  return render(
    <ComposerPickerFooter
      traits={{
        provider: ProviderDriverKind.make("claudeAgent"),
        instanceId: provider.instanceId,
        models: [speedModel],
        model: speedModel.slug,
        modelOptions: [],
        onModelOptionsChange: () => {},
      }}
      environmentId={null}
      provider={provider}
      runtimeMode="full-access"
      runtimeModeOptions={[]}
      onRuntimeModeChange={() => {}}
    />,
    { router: false }, // no routes involved
  );
}
it("explains Fast and Ultracode where they are toggled", async () => {
  await using screen = await renderSpeedFooter({
    instanceId: ProviderInstanceId.make("claudeAgent"),
    auth: { status: "authenticated", type: "apiKey", label: "Claude API Key" },
  });
  const fast = screen.getByRole("button", { name: "Fast" });
  const ultracode = screen.getByRole("button", { name: "Ultracode" });
  const fastDescription = page.getByText(/higher price per token/);

  await expect.element(fast).toHaveAttribute("aria-pressed", "false");
  await fast.hover();
  await expect.element(fastDescription).toBeVisible();
  await userEvent.unhover(fast);
  await expect.element(fastDescription).not.toBeInTheDocument();
  await ultracode.hover();
  await expect.element(page.getByText(/Uses many times the tokens/)).toBeVisible();
});

it.each([
  {
    route: "a subscription",
    instanceId: "claudeAgent",
    auth: { status: "authenticated", type: "team", label: "Claude Team Subscription" },
    plan: false,
    fast: /faster output\. Uses your subscription's quota faster/,
  },
  {
    route: "a LibraOS plan",
    instanceId: "libraosClaude",
    auth: { status: "authenticated" },
    plan: true,
    fast: /faster output\. Uses your LibraOS plan allowance faster/,
  },
  {
    route: "LibraOS credits",
    instanceId: "libraosClaude",
    auth: { status: "authenticated" },
    plan: false,
    fast: /faster output, at a higher price per token/,
  },
  {
    route: "an API key",
    instanceId: "claudeAgent",
    auth: { status: "authenticated", type: "apiKey", label: "Claude API Key" },
    plan: false,
    fast: /faster output, at a higher price per token/,
  },
  {
    route: "a relay nobody can tell about",
    instanceId: "claudeAgent",
    auth: { status: "authenticated", endpoint: "https://relay.example.com" },
    plan: true,
    fast: /faster output\. Costs more than Standard/,
  },
  {
    route: "a custom gateway at the LibraOS Gateway, while the sign-in has a plan",
    instanceId: "gw-acme-claude",
    auth: { status: "authenticated", type: "customEndpoint", endpoint: "https://api.libraos.com" },
    plan: true,
    fast: /faster output\. Costs more than Standard/,
  },
  {
    route: "a pasted Gateway key, while the sign-in has a plan",
    instanceId: "libraosClaude",
    auth: { status: "authenticated" },
    plan: true,
    fromSignIn: false,
    fast: /faster output\. Costs more than Standard/,
  },
] as const)("says what Fast costs on $route", async (billing) => {
  using _plan = withLibraosPlan(billing.plan, "fromSignIn" in billing ? billing.fromSignIn : true);
  await using screen = await renderSpeedFooter({
    instanceId: ProviderInstanceId.make(billing.instanceId),
    auth: billing.auth,
  });
  await screen.getByRole("button", { name: "Fast" }).hover();
  await expect.element(page.getByText(billing.fast)).toBeVisible();
});

/** Codex with a configured service tier, which the server marks as the default. */
function CodexTierFooter(props: {
  configured: "default" | "priority";
  onTier: (tier: unknown) => void;
}) {
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  return (
    <ComposerPickerFooter
      traits={{
        provider: ProviderDriverKind.make("codex"),
        instanceId: ProviderInstanceId.make("codex"),
        models: [
          {
            slug: "gpt-5.5",
            name: "GPT-5.5",
            isCustom: false,
            capabilities: createModelCapabilities({
              optionDescriptors: [
                {
                  id: "serviceTier",
                  label: "Service Tier",
                  type: "select",
                  currentValue: props.configured,
                  options: [
                    { id: "default", label: "Standard", isDefault: props.configured === "default" },
                    { id: "priority", label: "Fast", isDefault: props.configured === "priority" },
                  ],
                },
              ],
            }),
          },
        ],
        model: "gpt-5.5",
        modelOptions: options,
        onModelOptionsChange: (next) => {
          setOptions(next ?? []);
          props.onTier(next?.find((option) => option.id === "serviceTier")?.value);
        },
      }}
      environmentId={null}
      runtimeMode="full-access"
      runtimeModeOptions={[]}
      onRuntimeModeChange={() => {}}
    />
  );
}

it.each(["default", "priority"] as const)(
  "knows Codex's Fast tier by its id when %s is configured",
  async (configured) => {
    const tiers: unknown[] = [];
    await using screen = await render(
      <CodexTierFooter configured={configured} onTier={(tier) => tiers.push(tier)} />,
      { router: false }, // no routes involved
    );
    const fast = screen.getByRole("button", { name: "Fast" });
    const startsFast = configured === "priority";
    await expect.element(fast).toHaveAttribute("aria-pressed", String(startsFast));
    await fast.hover();
    await expect.element(page.getByText(/Same model with faster output/)).toBeVisible();
    await userEvent.click(fast);
    await expect.element(fast).toHaveAttribute("aria-pressed", String(!startsFast));
    await userEvent.click(fast);
    await expect.element(fast).toHaveAttribute("aria-pressed", String(startsFast));
    expect(tiers).toEqual(startsFast ? ["default", "priority"] : ["priority", "default"]);
  },
);

/** Claude Code's effort, with the prompt an Ultrathink prefix can own. */
function UltrathinkFooter(props: { prompt: string }) {
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  const [prompt, setPrompt] = useState(props.prompt);
  return (
    <>
      <ComposerPickerFooter
        traits={{
          provider: ProviderDriverKind.make("claudeAgent"),
          instanceId: ProviderInstanceId.make("claudeAgent"),
          models: [
            {
              slug: "claude-opus-5-5",
              name: "Claude Opus 5.5",
              isCustom: false,
              capabilities: createModelCapabilities({
                optionDescriptors: [
                  {
                    id: "effort",
                    label: "Effort",
                    type: "select",
                    currentValue: "high",
                    promptInjectedValues: ["ultrathink"],
                    options: [
                      { id: "low", label: "Low" },
                      { id: "high", label: "High" },
                      { id: "max", label: "Max" },
                      { id: "ultrathink", label: "Ultrathink" },
                    ],
                  },
                ],
              }),
            },
          ],
          model: "claude-opus-5-5",
          modelOptions: options,
          onModelOptionsChange: (next) => setOptions(next ?? []),
          promptUltrathink: readPromptUltrathink(prompt),
          onPromptEdit: (edit) => setPrompt(edit),
        }}
        environmentId={null}
        runtimeMode="full-access"
        runtimeModeOptions={[]}
        onRuntimeModeChange={() => {}}
      />
      <output>{prompt}</output>
    </>
  );
}

it.each(["End", "a press on its last stop"])(
  "goes from an Ultrathink prompt straight to Max with %s",
  async (way) => {
    await using screen = await render(<UltrathinkFooter prompt="Ultrathink: hello" />, {
      router: false, // no routes involved
    });
    const slider = screen.getByRole("slider", { name: "Effort" });
    await expect.element(slider).toHaveAttribute("aria-valuetext", "Ultrathink");
    if (way === "End") {
      slider.element().focus();
      await userEvent.keyboard("{End}");
    } else {
      const { width, height } = slider.element().getBoundingClientRect();
      await userEvent.click(slider, { position: { x: width - 4, y: height / 2 } });
    }
    await expect
      .element(screen.getByRole("status").getByText("hello", { exact: true }))
      .toBeVisible();
    await expect.element(slider).toHaveAttribute("aria-valuetext", "Max");
  },
);

function EffortFooter(props: {
  descriptor: Partial<Extract<ProviderOptionDescriptor, { type: "select" }>>;
  model: string;
  /** The effort the agent reports it runs at. */
  reported?: string | undefined;
}) {
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>(
    // A model that is gone keeps the options it ran with.
    props.model === "deep-model" ? [] : [{ id: "effort", value: "high" }],
  );
  return (
    <ComposerPickerFooter
      traits={{
        provider: ProviderDriverKind.make("acpRegistry"),
        instanceId: ProviderInstanceId.make("devin"),
        models: [
          {
            slug: "deep-model",
            name: "Deep model",
            isCustom: false,
            capabilities: createModelCapabilities({
              optionDescriptors: [
                {
                  id: "effort",
                  label: "Effort",
                  type: "select",
                  role: "reasoning",
                  options: [],
                  ...props.descriptor,
                },
              ],
            }),
          },
        ],
        model: props.model,
        modelOptions: options,
        onModelOptionsChange: (next) => setOptions(next ?? []),
        reportedModelSelection: props.reported
          ? {
              instanceId: ProviderInstanceId.make("devin"),
              model: props.model,
              options: [{ id: "effort", value: props.reported }],
            }
          : null,
      }}
      environmentId={null}
      runtimeMode="full-access"
      runtimeModeOptions={[]}
      onRuntimeModeChange={() => {}}
    />
  );
}

function renderEffortFooter(
  descriptor: Partial<Extract<ProviderOptionDescriptor, { type: "select" }>>,
  model = "deep-model",
  reported?: string,
) {
  // No routes involved.
  return render(<EffortFooter descriptor={descriptor} model={model} reported={reported} />, {
    router: false,
  });
}

it("orders reasoning levels weakest first however the agent lists them", async () => {
  await using screen = await renderEffortFooter({
    currentValue: "medium",
    // High to low, with no off level to mark the order, and a level of the agent's own kept in place.
    options: ["max", "high", "turbo", "medium", "low"].map((id) => ({ id, label: id })),
  });
  const slider = screen.getByRole("slider", { name: "Effort" });
  // low, medium, turbo, high, max
  await expect.element(slider).toHaveAttribute("aria-valuenow", "1");
  await userEvent.click(slider);
  await userEvent.keyboard("{Home}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "low");
  await userEvent.keyboard("{ArrowRight}{ArrowRight}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "turbo");
  await userEvent.keyboard("{End}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "max");
});

it("selects no level for a value the slider does not offer", async () => {
  await using screen = await renderEffortFooter(
    {
      currentValue: "high",
      options: [
        { id: "low", label: "Low" },
        { id: "high", label: "High" },
      ],
    },
    "deep-model",
    // The agent runs at a level it does not offer to pick.
    "auto",
  );
  const slider = screen.getByRole("slider", { name: "Effort" });
  await expect.element(slider).toHaveAttribute("aria-valuetext", "auto");
  expect(slider.element().hasAttribute("aria-valuenow")).toBe(false);
  expect(slider.element().querySelector("[data-effort-thumb]")).toBeNull();
});

it("keeps the keyboard on the slider when a level brings a cost note", async () => {
  await using screen = await renderEffortFooter({
    currentValue: "max",
    // Codex's Ultra explains its cost on hover.
    options: [
      { id: "high", label: "High" },
      { id: "max", label: "Max" },
      { id: "ultra", label: "Ultra", description: "Delegates to sub-agents, so it costs more" },
    ],
  });
  const slider = screen.getByRole("slider", { name: "Effort" });
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Max");
  slider.element().focus();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Ultra");
  await expect.element(slider).toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Max");
  await expect.element(slider).toHaveFocus();
});

it("shows an unavailable model's options read-only", async () => {
  await using screen = await renderEffortFooter(
    { options: [{ id: "high", label: "High" }] },
    "gone-model",
  );
  await expect.element(screen.getByText("Effort: high", { exact: true })).toBeInTheDocument();
  expect(document.querySelector('[role="slider"]')).toBeNull();
});

// Last in the file: the viewport stays set for the tests after it.
it.each(["en", "de"])(
  "keeps every footer control inside the popup at 360 px (%s)",
  async (locale) => {
    await page.viewport(360, 800);
    const instanceId = ProviderInstanceId.make("claudeAgent");
    const model: ServerProviderModel = {
      slug: "claude-opus-5-5",
      name: "Claude Opus 5.5",
      isCustom: false,
      capabilities: createModelCapabilities({
        optionDescriptors: [
          {
            id: "effort",
            label: "Effort",
            type: "select",
            role: "reasoning",
            currentValue: "xhigh",
            options: ["low", "medium", "high", "xhigh", "max"].map((id) => ({ id, label: id })),
          },
          {
            id: "mode",
            label: "Session Mode",
            type: "select",
            currentValue: "bypass",
            options: [
              { id: "code", label: "Code" },
              { id: "bypass", label: "Bypass Permissions" },
            ],
          },
          { id: "auto_approve", label: "Auto-approve tools", type: "boolean", currentValue: false },
          { id: "fastMode", label: "Fast Mode", type: "boolean" },
          { id: "ultracode", label: "Ultracode", type: "boolean" },
        ],
      }),
    };
    const entries = deriveProviderInstanceEntries([
      {
        instanceId,
        driver: ProviderDriverKind.make("claudeAgent"),
        enabled: true,
        installed: true,
        version: null,
        status: "ready",
        auth: { status: "authenticated" },
        checkedAt: "2026-01-01T00:00:00.000Z",
        models: [model],
        slashCommands: [],
        skills: [],
      },
    ]);
    await using screen = await render(
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={instanceId}
        model={model.slug}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={new Map([[instanceId, [model]]])}
        triggerAriaLabel="Choose model"
        onInstanceModelChange={vi.fn()}
        footer={
          <ComposerPickerFooter
            traits={{
              provider: ProviderDriverKind.make("claudeAgent"),
              instanceId,
              models: [model],
              model: model.slug,
              modelOptions: [],
              onModelOptionsChange: () => {},
            }}
            environmentId={null}
            runtimeMode="full-access"
            runtimeModeOptions={runtimeModeOptions.map((mode) => resolveRuntimeModeOption(mode))}
            onRuntimeModeChange={() => {}}
          />
        }
      />,
      { router: false, locale }, // no routes involved
    );
    await screen.getByRole("button", { name: "Choose model" }).click();
    await expect.element(page.getByRole("slider")).toBeVisible();
    // The popup scales in from its starting style; measured mid-way it looks narrower than where
    // it settles.
    await vi.waitFor(() => {
      expect(document.querySelector("[data-starting-style]")).toBeNull();
      const running = document
        .getAnimations()
        .filter(
          (animation) =>
            animation.playState === "running" &&
            animation.effect?.getTiming().iterations !== Infinity,
        );
      expect(running).toEqual([]);
    });
    const popup = document
      .querySelector("[data-model-picker-effort]")!
      .parentElement!.getBoundingClientRect();
    expect(popup.left).toBeGreaterThanOrEqual(0);
    expect(popup.right).toBeLessThanOrEqual(360);
    const list = document.querySelector("[data-model-picker-content]")!.getBoundingClientRect();
    expect(list.right).toBeLessThanOrEqual(popup.right);
    const controls = [
      ...document.querySelectorAll<HTMLElement>(
        "[data-model-picker-effort] :is([data-effort-row], [data-composer-permissions-trigger])",
      ),
    ];
    // The slider, its label's neighbours, Ultracode, Fast and permissions.
    expect(controls.length).toBeGreaterThanOrEqual(5);
    for (const control of controls) {
      const box = control.getBoundingClientRect();
      const name = control.getAttribute("aria-label") ?? control.textContent;
      expect(box.left, name ?? "").toBeGreaterThanOrEqual(popup.left);
      expect(box.right, name ?? "").toBeLessThanOrEqual(popup.right);
      expect(box.bottom, name ?? "").toBeLessThanOrEqual(popup.bottom);
    }
  },
);

import { WS_METHODS } from "@t3tools/contracts/rpc";
import { ServerSettings, type ServerSettingsPatch } from "@t3tools/contracts/settings";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import {
  answerRpc,
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";
import { chooseTranscriptCleanup } from "../../speech/voiceConsent";
// The settings routes load their panels lazily; importing them here keeps that out of the timeout.
import "./SettingsPanels";
import "./SourceControlWritingSettings";
import "./VoiceSettingsPanel";

// The socket is the only fake layer.
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

const HAIKU = { instanceId: "gw-workspace-claude", model: "claude-haiku-5-5" };
const LUNA = { instanceId: "codex", model: "gpt-6-luna" };
const model = (slug: string, name: string) => ({ slug, name, isCustom: false, capabilities: null });
const codex = { ...CODEX_PROVIDER, models: [model(LUNA.model, "GPT-6 Luna")] };
const gateway = {
  ...CLAUDE_PROVIDER,
  instanceId: HAIKU.instanceId,
  displayName: "Claude Code · Company",
  models: [model(HAIKU.model, "Claude Haiku 5.5")],
};
const workspace = {
  providerInstances: {
    [HAIKU.instanceId]: {
      driver: "claudeAgent",
      enabled: true,
      config: { customModels: [{ slug: HAIKU.model }], onlyCustomModels: true },
    },
  },
  workspaceTextModel: HAIKU,
};

const decodeSettings = Schema.decodeUnknownSync(ServerSettings);

function setup(providers: ReadonlyArray<unknown>, settings: Record<string, unknown>) {
  const saved: ServerSettingsPatch[] = [];
  const stack = new DisposableStack();
  // The cleanup model shows only once cleanup is on.
  chooseTranscriptCleanup(true);
  stack.defer(() => chooseTranscriptCleanup(false));
  stack.use(installFakeEnvironment([], { providers, settings }));
  stack.use(
    answerRpc(WS_METHODS.serverUpdateSettings, (input) => {
      const { patch } = input as { readonly patch: ServerSettingsPatch };
      saved.push(patch);
      return Effect.succeed(applyServerSettingsPatch(decodeSettings(settings), patch));
    }),
  );
  return { saved, [Symbol.dispose]: () => stack.dispose() };
}

it("Reset puts a workspace's text model back on its gateway, not on the person's own Codex (core#2263)", async () => {
  using env = setup([codex, gateway], { ...workspace, textGenerationModelSelection: LUNA });
  await page.viewport(1280, 900);
  await using _app = await openApp(`/settings/threads?machine=${ENVIRONMENT_ID}`);
  const reset = page.getByRole("button", { name: "Reset text generation model to default" });
  await reset.click();
  await vi.waitFor(() => expect(env.saved).toEqual([{ textGenerationModelSelection: HAIKU }]));
  // The gateway's own is the default there, so nothing is left to reset.
  await expect.element(reset).not.toBeInTheDocument();
});

const gone = {
  availability: "unavailable",
  enabled: false,
  installed: false,
  status: "error",
  auth: { status: "unknown" },
  models: [],
};
const openCode = {
  ...CODEX_PROVIDER,
  instanceId: "opencode",
  driver: "opencode",
  auth: { status: "authenticated", anonymous: true },
  models: [model("opencode/big-pickle", "Big Pickle")],
};
const qwen = { instanceId: "opencode", model: "ollama/qwen" };

it.each([
  {
    where: "a workspace whose gateway can't be used",
    providers: [codex, { ...gateway, ...gone }],
    settings: { ...workspace, textGenerationModelSelection: HAIKU },
    path: "source-control",
    hash: "source-control-writer-model",
    name: "Use a separate source control writer model",
    label: "Source control writer model",
    pick: /^GPT-6 Luna/,
    saved: { sourceControlWriterModelSelection: expect.objectContaining(LUNA) },
  },
  {
    where: "a computer left with OpenCode's public models",
    providers: [openCode],
    settings: { textGenerationModelSelection: qwen },
    path: "source-control",
    hash: "source-control-writer-model",
    name: "Use a separate source control writer model",
    label: "Source control writer model",
    pick: /^Big Pickle/,
    saved: {
      sourceControlWriterModelSelection: expect.objectContaining({ model: "opencode/big-pickle" }),
    },
  },
  {
    where: "a workspace whose gateway can't be used",
    providers: [codex, { ...gateway, ...gone }],
    settings: {
      ...workspace,
      textGenerationModelSelection: HAIKU,
      reviewGuidesEnabled: true,
    },
    path: "source-control",
    hash: "review-guide-model",
    name: "Use a separate review guide model",
    label: "Review guide model",
    pick: /^GPT-6 Luna/,
    saved: { reviewGuideModelSelection: expect.objectContaining(LUNA) },
  },
  {
    where: "a workspace whose gateway can't be used",
    providers: [codex, { ...gateway, ...gone }],
    settings: { ...workspace, textGenerationModelSelection: HAIKU },
    path: "voice",
    hash: "speech-post-processing-model",
    name: "Use a separate cleanup model",
    label: "Choose model",
    pick: /^GPT-6 Luna/,
    saved: { speechPostProcessingModelSelection: expect.objectContaining(LUNA) },
  },
])(
  "$name waits for a model to be chosen on $where (core#2263)",
  async ({ providers, settings, path, hash, name, label, pick, saved }) => {
    using env = setup(providers, settings);
    await page.viewport(1280, 900);
    await using _app = await openApp(`/settings/${path}?machine=${ENVIRONMENT_ID}#${hash}`);
    const toggle = page.getByRole("switch", { name });
    await toggle.click();
    await expect.element(toggle).toBeChecked();
    const picker = page.getByRole("button", { name: label });
    await expect.element(picker).toHaveTextContent("Choose model");
    expect(env.saved).toEqual([]);
    await picker.click();
    await page.getByRole("option", { name: pick }).click();
    await vi.waitFor(() => expect(env.saved).toEqual([saved]));
  },
);

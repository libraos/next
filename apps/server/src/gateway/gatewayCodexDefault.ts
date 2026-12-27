import { customGatewayIdOfInstance } from "@t3tools/contracts/customGateway";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { BundledCodexArchive } from "../provider/CodexInstallation.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  clearFirstRunChoice,
  PI_DEFAULT_MODEL,
  readFirstRunChoice,
  writeFirstRunChoice,
} from "./firstRunChoice.ts";
import { customGatewayInstanceIds, GATEWAY_INSTANCE_IDS } from "./gatewaySetup.ts";

// Connecting a gateway on first run makes its Pi the default at once, because Pi works straight
// away. When the same gateway's Codex is ready, it takes over, unless the person chose since.

const codexBesidePi = (pi: ProviderInstanceId): ProviderInstanceId => {
  const gateway = customGatewayIdOfInstance(pi);
  return gateway === null ? GATEWAY_INSTANCE_IDS.codex : customGatewayInstanceIds(gateway).codex;
};

/** OpenAI's models are the ones every gateway's Responses API serves. */
const OPENAI_MODEL = /^(?:openai\/)?(?:gpt-|o\d|codex)/i;

export const codexDefaultModel = (codex: ServerProvider | undefined): string | null => {
  if (codex?.status !== "ready" || !codex.installed || !codex.enabled) return null;
  const models = codex.models.filter((model) => OPENAI_MODEL.test(model.slug));
  return (models.find((model) => model.isDefault) ?? models[0])?.slug ?? null;
};

const giveCodexTheDefault = Effect.fn("GatewayCodexDefault.give")(function* (stateDir: string) {
  const choice = yield* readFirstRunChoice(stateDir);
  if (choice?.by !== "pi") return;
  const settings = yield* ServerSettings.ServerSettingsService;
  const current = (yield* settings.getSettings).defaultModelSelection;
  // Recorded just before Pi is saved as the default, so none yet means wait.
  if (current === null) return;
  if (current.instanceId !== choice.instanceId || current.model !== PI_DEFAULT_MODEL) {
    yield* clearFirstRunChoice(stateDir);
    return;
  }
  const instanceId = codexBesidePi(choice.instanceId);
  const providers = yield* (yield* ProviderRegistry.ProviderRegistry).getProviders;
  const model = codexDefaultModel(providers.find((entry) => entry.instanceId === instanceId));
  if (model === null) return;
  yield* settings.updateSettings({ defaultModelSelection: { instanceId, model } });
  yield* writeFirstRunChoice(stateDir, { by: "codex", instanceId });
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    if ((yield* BundledCodexArchive) === null) return;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const providers = yield* ProviderRegistry.ProviderRegistry;
    const settings = yield* ServerSettings.ServerSettingsService;
    yield* Stream.merge(providers.streamChanges, settings.streamChanges).pipe(
      Stream.map(() => undefined),
      (changes) => Stream.concat(Stream.succeed(undefined), changes),
      Stream.runForEach(() => giveCodexTheDefault(stateDir).pipe(Effect.ignore({ log: true }))),
      Effect.forkScoped,
    );
  }),
);

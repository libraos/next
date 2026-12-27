import { customGatewayIdOfInstance, isGatewayInstanceId } from "@t3tools/contracts/customGateway";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ProviderInstallState } from "@t3tools/contracts/providerSetup";
import type { CodexSettings } from "@t3tools/contracts/settings";
import { appendPathDirectories } from "@t3tools/provider-core/server/instanceEnvironment";
import {
  makeManualOnlyProviderMaintenanceCapabilities,
  type ProviderMaintenanceCapabilities,
} from "@t3tools/provider-core/server/maintenanceResolver";
import type { ServerProviderDraft } from "@t3tools/provider-core/server/snapshotProbe";
import { resolveCommandPath } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClient from "effect/http/HttpClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as CodexInstallation from "../provider/CodexInstallation.ts";
import { CUSTOM_GATEWAY_KEY_ENV } from "./gatewaySetup.ts";

// A gateway's Codex needs no ChatGPT sign-in, so it can run the Codex the desktop app ships: the
// person's own `codex` when PATH has one, else the app's, unpacked the first time it is needed.

const RUNNING = new Set<ProviderInstallState["phase"]>(["downloading", "extracting", "verifying"]);
const RESPONSES_CHECK_TIMEOUT = "10 seconds";

/** The `base_url` this app wrote into a gateway agent's launch arguments; it ends in `/v1`. */
const gatewayBaseUrl = (launchArgs: string): string | null =>
  /model_providers\.[\w-]+\.base_url="([^"]+)"/.exec(launchArgs)?.[1] ?? null;

/**
 * Whether `<base>/responses` exists. The empty body is refused before any model runs, so asking is
 * free. Null when the answer does not say: a gateway may also give 404 for a model it lacks.
 */
const servesResponses = Effect.fn("GatewayCodex.servesResponses")(function* (
  base: string,
  key: string | undefined,
) {
  const http = yield* HttpClient.HttpClient;
  const request = HttpClientRequest.post(`${base}/responses`).pipe(
    HttpClientRequest.acceptJson,
    HttpClientRequest.bodyJsonUnsafe({}),
  );
  return yield* Effect.gen(function* () {
    const response = yield* http.execute(
      key ? HttpClientRequest.bearerToken(request, key) : request,
    );
    if (![404, 405, 501].includes(response.status)) {
      return response.status === 400 || response.status === 422 ? true : null;
    }
    return /model/i.test(yield* response.text) ? null : false;
  }).pipe(
    // A redirect could carry the key to another origin.
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.timeoutOption(RESPONSES_CHECK_TIMEOUT),
    Effect.map(Option.getOrNull),
    Effect.orElseSucceed(() => null),
  );
});

export const makeGatewayCodex = Effect.fn("GatewayCodex.make")(function* (input: {
  readonly instanceId: ProviderInstanceId;
  readonly enabled: boolean;
  readonly config: CodexSettings;
  readonly environment: NodeJS.ProcessEnv;
}) {
  const unchanged = {
    environment: input.environment,
    explain: (draft: ServerProviderDraft) => Effect.succeed(draft),
    maintenance: (capabilities: ProviderMaintenanceCapabilities) => Effect.succeed(capabilities),
    setUp: (_refresh: Effect.Effect<unknown>) => Effect.void,
  };
  if (!isGatewayInstanceId(input.instanceId)) return unchanged;

  const http = yield* HttpClient.HttpClient;
  const installation = yield* CodexInstallation.CodexInstallation;
  const ownCommand = ["", "codex"].includes(input.config.binaryPath.trim());
  const shipsCodex = (yield* CodexInstallation.BundledCodexArchive) !== null;
  const directory = ownCommand && shipsCodex ? yield* installation.agentBinDirectory : null;

  const personsOwn = resolveCommandPath("codex", { env: input.environment });

  const base =
    customGatewayIdOfInstance(input.instanceId) === null
      ? null
      : gatewayBaseUrl(input.config.launchArgs);
  // Only a yes is kept: a gateway that gains the endpoint is seen at the next check.
  const confirmed = yield* Ref.make(false);

  const explain = Effect.fn("GatewayCodex.explain")(function* (draft: ServerProviderDraft) {
    if (!draft.enabled) return draft;
    if (!draft.installed) {
      if (directory === null) return draft;
      const state = yield* installation.state;
      if (RUNNING.has(state.phase)) {
        return {
          ...draft,
          status: "warning" as const,
          message: "Setting up Codex. This can take a minute.",
        };
      }
      return state.phase === "failed" && state.message !== null
        ? { ...draft, message: state.message }
        : draft;
    }
    if (base === null || (yield* Ref.get(confirmed))) return draft;
    const serves = yield* servesResponses(
      base,
      input.environment[CUSTOM_GATEWAY_KEY_ENV]?.trim(),
    ).pipe(Effect.provideService(HttpClient.HttpClient, http));
    if (serves === true) yield* Ref.set(confirmed, true);
    if (serves !== false) return draft;
    return {
      ...draft,
      status: "error" as const,
      message: `Codex can't use this gateway: ${new URL(base).host} has no Responses API (/v1/responses). Use Pi or opencode with it.`,
    };
  });

  /** Unpacks the shipped Codex when nothing else answers to `codex`, and re-checks as it goes. */
  const setUp = Effect.fn("GatewayCodex.setUp")(function* (refresh: Effect.Effect<unknown>) {
    if (directory === null || !input.enabled) return;
    yield* installation.changes.pipe(
      Stream.filter((state) => state.operationId !== null),
      Stream.map((state) => (RUNNING.has(state.phase) ? "running" : state.phase)),
      Stream.changes,
      Stream.runForEach(() => refresh),
      Effect.forkScoped,
    );
    if ((yield* personsOwn) !== null) return;
    yield* installation.resolve().pipe(
      Effect.catch(() => installation.start),
      Effect.ignore({ log: true }),
    );
  });

  const environment =
    directory === null
      ? input.environment
      : yield* appendPathDirectories(input.environment, [directory]);
  const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>();

  /** The shipped Codex changes with the app, so nobody is told to update it. */
  const maintenance = Effect.fn("GatewayCodex.maintenance")(function* (
    capabilities: ProviderMaintenanceCapabilities,
  ) {
    if (directory === null) return capabilities;
    return (yield* personsOwn) === null
      ? makeManualOnlyProviderMaintenanceCapabilities({
          provider: capabilities.provider,
          packageName: null,
        })
      : capabilities;
  }, Effect.provideContext(services));

  return { environment, explain, maintenance, setUp };
});

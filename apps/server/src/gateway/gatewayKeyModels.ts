import type { CustomGatewayAgent, CustomGatewayMediaModel } from "@t3tools/contracts/customGateway";
import { libraosGatewayOrigin, type LibraosGatewayModel } from "@t3tools/contracts/libraosGateway";
import type { CustomModelSetting } from "@t3tools/contracts/model";
import type { EndpointKeyModels } from "@t3tools/provider-core/server/snapshotProbe";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Deferred from "effect/Deferred";
import * as Ref from "effect/Ref";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClient from "effect/http/HttpClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import {
  type ClaudeModelCatalog,
  scopeClaudeModelCatalog,
} from "../provider/ClaudeModelCatalog.ts";
import {
  enterpriseKeyModels,
  GATEWAY_KEY_SECRET,
  gatewayAgentModels,
  gatewayRefusal,
  isKeyRefusal,
  parseCodingAgents,
  parseGatewayMediaModels,
  parseGatewayModels,
  parseGeminiEndpoints,
  parseGeminiModels,
} from "./gatewaySetup.ts";
import { certificateProblem } from "../agentd/systemCertificates.ts";
import { isRelayToken, throughRelay } from "./relayRoute.ts";

const CHECK_TIMEOUT = Duration.seconds(15);

export type GatewayModelsAnswer =
  | {
      readonly kind: "models";
      readonly models: ReadonlyArray<LibraosGatewayModel>;
      /** Listed models that are not for chat: video, image, audio or vectors. */
      readonly media: ReadonlyArray<CustomGatewayMediaModel>;
      /** Models the list says Gemini's own API serves, `only` there; empty without `endpoints`. */
      readonly gemini: ReadonlyMap<string, { readonly only: boolean }>;
    }
  /** 401: the key is revoked or deleted; 403: it may not list models. */
  | { readonly kind: "refused"; readonly message: string; readonly status: number }
  | {
      readonly kind: "unavailable";
      readonly message: string;
      /** TLS refused the gateway's certificate; trusting another CA may fix it. */
      readonly untrusted?: true;
    };

// Anthropic's own API refuses a Bearer key; gateways in its format take one.
const withKey = (request: HttpClientRequest.HttpClientRequest, base: string, key: string) =>
  new URL(base).hostname === "api.anthropic.com"
    ? request.pipe(
        HttpClientRequest.setHeader("x-api-key", key),
        HttpClientRequest.setHeader("anthropic-version", "2023-06-01"),
      )
    : HttpClientRequest.bearerToken(request, key);

/**
 * Asks `<base>/models` which models `key` allows; `base` ends in `/v1`. Never fails: an unreachable
 * gateway is an answer. `name` is how its messages call it.
 */
export const askModels = Effect.fn("Gateway.askModels")(function* (gateway: {
  readonly base: string;
  readonly name: string;
  readonly key: string | null;
}) {
  const http = yield* HttpClient.HttpClient;
  const unreachable: GatewayModelsAnswer = {
    kind: "unavailable",
    message: `Couldn't reach ${gateway.name} at ${new URL(gateway.base).host}. Check your connection.`,
  };
  const request = HttpClientRequest.get(`${gateway.base}/models`).pipe(
    HttpClientRequest.acceptJson,
  );
  const ask = Effect.gen(function* () {
    const response = yield* http
      .execute(gateway.key === null ? request : withKey(request, gateway.base, gateway.key))
      .pipe(
        // A redirect could carry the key to another origin.
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        Effect.result,
      );
    if (response._tag === "Failure") {
      const message = certificateProblem(response.failure, {
        name: gateway.name,
        host: new URL(gateway.base).host,
      });
      return message === null
        ? unreachable
        : ({ kind: "unavailable", message, untrusted: true } satisfies GatewayModelsAnswer);
    }
    const body = yield* response.success.json.pipe(Effect.orElseSucceed((): unknown => undefined));
    const status = response.success.status;
    if (status < 200 || status >= 300) {
      const message = gatewayRefusal(status, body, {
        name: gateway.name,
        ...(gateway.key === null ? {} : { key: gateway.key }),
      });
      return (
        isKeyRefusal(status)
          ? { kind: "refused", message, status }
          : { kind: "unavailable", message }
      ) satisfies GatewayModelsAnswer;
    }
    const models = parseGatewayModels(body);
    return (
      models === null
        ? {
            kind: "unavailable",
            message: `${gateway.name} answered with an unreadable model list.`,
          }
        : {
            kind: "models",
            models,
            media: parseGatewayMediaModels(body),
            gemini: parseGeminiEndpoints(body),
          }
    ) satisfies GatewayModelsAnswer;
  });
  // The deadline covers the body too: a gateway that stalls mid-answer must not hold a refresh.
  return yield* ask.pipe(
    Effect.timeoutOption(CHECK_TIMEOUT),
    Effect.map(Option.getOrElse(() => unreachable)),
  );
});

/** A gateway's JSON answer at `url`, or null for any failure: what it adds is a hint. */
const askHint = Effect.fn("Gateway.askHint")(function* (
  url: string,
  key: (request: HttpClientRequest.HttpClientRequest) => HttpClientRequest.HttpClientRequest,
) {
  const http = yield* HttpClient.HttpClient;
  const request = key(HttpClientRequest.get(url).pipe(HttpClientRequest.acceptJson));
  return yield* http.execute(request).pipe(
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.flatMap((response) =>
      response.status >= 200 && response.status < 300 ? response.json : Effect.succeed(null),
    ),
    Effect.timeoutOption(CHECK_TIMEOUT),
    Effect.map(Option.getOrNull),
    Effect.orElseSucceed((): unknown => null),
  );
});

/**
 * The agents a Computing Gateway holds each of `key`'s models to (`<base>/coding-agents`); null
 * when it does not say (an older gateway, or another kind of endpoint).
 */
export const askCodingAgents = Effect.fn("Gateway.askCodingAgents")(function* (gateway: {
  readonly base: string;
  readonly key: string | null;
}): Effect.fn.Return<
  ReadonlyMap<string, ReadonlyArray<CustomGatewayAgent>> | null,
  never,
  HttpClient.HttpClient
> {
  const { key } = gateway;
  const body = yield* askHint(`${gateway.base}/coding-agents`, (request) =>
    key === null ? request : HttpClientRequest.bearerToken(request, key),
  );
  return body === null ? null : parseCodingAgents(body);
});

/** The models a gateway serves on Gemini's own API (`<origin>/v1beta/models`); null if it does not say. */
export const askGeminiModels = Effect.fn("Gateway.askGeminiModels")(function* (gateway: {
  readonly origin: string;
  readonly key: string | null;
}): Effect.fn.Return<ReadonlyArray<string> | null, never, HttpClient.HttpClient> {
  const { key } = gateway;
  const body = yield* askHint(`${gateway.origin}/v1beta/models`, (request) =>
    key === null ? request : HttpClientRequest.setHeader(request, "x-goog-api-key", key),
  );
  return body === null ? null : parseGeminiModels(body);
});

/** Asks LibraOS Gateway which models `key` allows. */
export const askGatewayModels = (key: string) =>
  askModels({ base: `${libraosGatewayOrigin()}/v1`, name: "LibraOS Gateway", key });

/**
 * Reads, each time it runs, the key this app connected to the Gateway (a sign-in's model key or a
 * pasted one); none without a secret store or a key.
 */
export const makeConnectedGatewayKey = Effect.gen(function* () {
  const secrets = yield* Effect.serviceOption(ServerSecretStore.ServerSecretStore);
  return Option.match(secrets, {
    onNone: () => Effect.succeed(Option.none<string>()),
    onSome: (store) =>
      store.get(GATEWAY_KEY_SECRET).pipe(
        Effect.map(Option.map((bytes) => new TextDecoder().decode(bytes).trim())),
        Effect.map(Option.filter((key) => key !== "")),
        Effect.orElseSucceed(() => Option.none<string>()),
      ),
  });
});

/** Marked while Console's plans last said Enterprise for the connected key's account. */
export const enterpriseMarkerFile = (path: Path.Path, stateDir: string) =>
  path.join(stateDir, "agentd", "libraos-gateway-enterprise");

/** Reads, each time it runs, whether the connected key's account is on Enterprise. */
const makeConnectedEnterprise = Effect.gen(function* () {
  const config = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  const fs = yield* Effect.serviceOption(FileSystem.FileSystem);
  const path = yield* Effect.serviceOption(Path.Path);
  if (Option.isNone(config) || Option.isNone(fs) || Option.isNone(path)) {
    return Effect.succeed(false);
  }
  return fs.value
    .exists(enterpriseMarkerFile(path.value, config.value.stateDir))
    .pipe(Effect.orElseSucceed(() => false));
});

/**
 * Every model the key an agent sends to the Gateway allows (`family`'s own without the prefix, the
 * rest by full id); another endpoint is not asked. Down Gateway: the key's last answer (a refusal is empty),
 * else `known` only for the connected key it was stored from, else none. On Enterprise the connected
 * key's list is split by agent as the saved lists are, since the probes list it in their place.
 */
export const makeGatewayKeyModels = Effect.fn("LibraosGateway.makeGatewayKeyModels")(function* (
  family?: "anthropic" | "openai",
) {
  const http = yield* HttpClient.HttpClient;
  const connectedKey = yield* makeConnectedGatewayKey;
  const connectedEnterprise = yield* makeConnectedEnterprise;
  // Kept before the Enterprise split, so a plan that changes later splits it as the plan is then.
  // In memory only, beside the environment the key was read from; never written or logged.
  const lastAllowed = new Map<string, ReadonlyArray<CustomModelSetting>>();
  const forPlan = Effect.fn("LibraosGateway.keyModelsForPlan")(function* (
    key: string,
    models: ReadonlyArray<CustomModelSetting>,
  ) {
    if (models.length === 0 || !(yield* connectedEnterprise)) return models;
    const connected = yield* connectedKey;
    return Option.isSome(connected) && connected.value === key
      ? enterpriseKeyModels(models, family)
      : models;
  });
  const keyModels: EndpointKeyModels = ({ endpoint, key: sent, known }) => {
    if (throughRelay(endpoint) !== libraosGatewayOrigin()) return Effect.undefined;
    // An agent at the relay sends its token, which the relay swaps for the connected key.
    if (isRelayToken(sent)) {
      return connectedKey.pipe(
        Effect.flatMap((key) =>
          Option.isSome(key)
            ? keyModels({ endpoint, key: key.value, ...(known === undefined ? {} : { known }) })
            : Effect.succeed([]),
        ),
      );
    }
    const key = sent;
    if (!key) return Effect.succeed([]);
    return askGatewayModels(key).pipe(
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.flatMap((answer): Effect.Effect<ReadonlyArray<CustomModelSetting>> => {
        if (answer.kind === "models") {
          const models = family
            ? gatewayAgentModels(answer.models, family)
            : answer.models.map((model) => ({
                slug: model.id,
                ...(model.name ? { name: model.name } : {}),
              }));
          lastAllowed.set(key, models);
          return Effect.succeed(models);
        }
        if (answer.kind === "refused") {
          lastAllowed.set(key, []);
          return Effect.succeed([]);
        }
        const last = lastAllowed.get(key);
        if (last !== undefined || known === undefined) return Effect.succeed(last ?? []);
        return connectedKey.pipe(
          Effect.map((connected) =>
            Option.isSome(connected) && connected.value === key ? known : [],
          ),
        );
      }),
      Effect.flatMap((models) => forPlan(key, models)),
    );
  };
  return keyModels;
});

/**
 * Keeps the list `keyModels` last gave this agent, so its turns read an id the way its picker
 * showed it even when the agent's own settings list no models (a hand-configured endpoint).
 * `routed` waits for the first answer (or `settle`, when no check reaches the Gateway), so a turn
 * dispatched while the list is still pending does not read the agent's whole catalog.
 */
export const rememberServedModels = Effect.fn("LibraosGateway.rememberServedModels")(function* (
  keyModels: EndpointKeyModels,
) {
  const served = yield* Ref.make<ReadonlyArray<CustomModelSetting> | undefined>(undefined);
  const answered = yield* Deferred.make<void>();
  const settle = Deferred.succeed(answered, undefined).pipe(Effect.asVoid);
  const remembering: EndpointKeyModels = (input) =>
    keyModels(input).pipe(
      Effect.tap((models) => Ref.set(served, models)),
      Effect.ensuring(settle),
    );
  const routed = Effect.fn("LibraosGateway.routedCatalog")(function* (catalog: ClaudeModelCatalog) {
    // Same allowance as Claude's model routes; an expired wait counts as settled.
    yield* Deferred.await(answered).pipe(Effect.timeoutOption("2 minutes"), Effect.andThen(settle));
    const models = yield* Ref.get(served);
    return models === undefined ? catalog : gatewayClaudeCatalog(catalog, models);
  });
  return { keyModels: remembering, settle, routed };
});

/**
 * The key's models are its exact ids: Claude's catalog aliases do not apply, so a literal `opus`
 * the key dropped is sent as `opus` (and refused there), not as the model the alias names.
 */
function gatewayClaudeCatalog(
  catalog: ClaudeModelCatalog,
  models: ReadonlyArray<CustomModelSetting>,
): ClaudeModelCatalog {
  const scoped = scopeClaudeModelCatalog(catalog, models);
  return {
    models: scoped.models.map((entry) =>
      entry.model.aliases?.length ? { ...entry, model: { ...entry.model, aliases: [] } } : entry,
    ),
  };
}

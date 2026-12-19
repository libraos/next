// @effect-diagnostics nodeBuiltinImport:off -- Effect's Crypto has no P-256 key generation or ES256 signing.
import * as NodeCrypto from "node:crypto";

import {
  computeDpopAccessTokenHash,
  type DpopPublicJwk,
  normalizeDpopHtu,
} from "@t3tools/shared/dpop";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";

// The device proof of libraos/cloud#917: a P-256 key per LibraOS sign-in, bound once to the sign-in's
// device session, signs a DPoP proof (RFC 9449) for each model call the loopback relay forwards
// with a Next key. Like the sign-in it sits beside, the private key never leaves this server.

export const PROOF_KEY_SECRET_NAME = "libraos-device-proof-key";
const PROOF_KEY_ROUTE = "/v1/device/proof-key";
const BIND_TIMEOUT = Duration.seconds(20);

const ProofKey = Schema.Struct({
  jwk: Schema.Struct({
    kty: Schema.Literal("EC"),
    crv: Schema.Literal("P-256"),
    x: Schema.String,
    y: Schema.String,
    d: Schema.String,
  }),
  /** `taken`: Console bound another key to this sign-in first (409 proof_key_bound). */
  binding: Schema.Literals(["new", "bound", "taken"]),
});
export type ProofKey = typeof ProofKey.Type;

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(ProofKey));
const encode = Schema.encodeSync(Schema.fromJsonString(ProofKey));

export const newProofKey = (): ProofKey => {
  const { privateKey } = NodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = privateKey.export({ format: "jwk" });
  return {
    jwk: { kty: "EC", crv: "P-256", x: jwk.x ?? "", y: jwk.y ?? "", d: jwk.d ?? "" },
    binding: "new",
  };
};

export const proofPublicJwk = (key: ProofKey): DpopPublicJwk => ({
  kty: key.jwk.kty,
  crv: key.jwk.crv,
  x: key.jwk.x,
  y: key.jwk.y,
});

const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** A compact ES256 DPoP proof for `method` and `url` (query and fragment dropped). */
export function signDpopProof(input: {
  readonly key: ProofKey;
  readonly method: string;
  readonly url: string;
  readonly nowMillis: number;
  /** Bound as `ath`, hashed exactly as sent. */
  readonly accessToken?: string;
}): string {
  const htu = normalizeDpopHtu(input.url) ?? input.url;
  const header = segment({ typ: "dpop+jwt", alg: "ES256", jwk: proofPublicJwk(input.key) });
  const payload = segment({
    htm: input.method.toUpperCase(),
    htu,
    jti: NodeCrypto.randomUUID(),
    iat: Math.floor(input.nowMillis / 1000),
    ...(input.accessToken === undefined
      ? {}
      : { ath: computeDpopAccessTokenHash(input.accessToken) }),
  });
  const privateKey = NodeCrypto.createPrivateKey({ key: input.key.jwk, format: "jwk" });
  const signature = NodeCrypto.sign("sha256", Buffer.from(`${header}.${payload}`), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return `${header}.${payload}.${signature.toString("base64url")}`;
}

/** Null when there is none or it can't be read: calls then go without a proof. */
export const readProofKey = Effect.fn("DeviceProofKey.read")(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const raw = yield* secrets
    .get(PROOF_KEY_SECRET_NAME)
    .pipe(Effect.orElseSucceed(() => Option.none<Uint8Array>()));
  if (Option.isNone(raw)) return null;
  return Option.getOrNull(decode(new TextDecoder().decode(raw.value)));
});

const writeProofKey = Effect.fn("DeviceProofKey.write")(function* (key: ProofKey) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  yield* secrets.set(PROOF_KEY_SECRET_NAME, new TextEncoder().encode(encode(key)));
});

export const forgetProofKey = Effect.fn("DeviceProofKey.forget")(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  yield* secrets.remove(PROOF_KEY_SECRET_NAME);
});

export type ProofKeyBinding = ProofKey["binding"] | "unanswered";

const proofKeyUrl = (consoleUrl: string) => `${consoleUrl.replace(/\/+$/, "")}${PROOF_KEY_ROUTE}`;

/**
 * The binding's first half, on the server that keeps the key: the kept key's binding when it is
 * settled, else a proof for Console's binding route, made by the key (a new one when `fresh` or
 * none is kept). `unanswered` when the key could not be kept.
 */
export const bindingProof = Effect.fn("DeviceProofKey.bindingProof")(function* (input: {
  readonly consoleUrl: string;
  readonly fresh: boolean;
  /** A proof even for a settled key, as for a sign-in that may be another than it was bound to. */
  readonly again?: boolean;
}) {
  const kept = input.fresh ? null : yield* readProofKey();
  const key = kept ?? newProofKey();
  if (kept === null) {
    const stored = yield* writeProofKey(key).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
    if (!stored) return { binding: "unanswered" } as const;
  }
  if (key.binding !== "new" && input.again !== true) return { binding: key.binding } as const;
  const proof = signDpopProof({
    key,
    method: "POST",
    url: proofKeyUrl(input.consoleUrl),
    nowMillis: yield* Clock.currentTimeMillis,
  });
  return { binding: "new", proof } as const;
});

/**
 * The second half, wherever the sign-in's token is: Console's answer to the proof. The first key
 * bound wins, and binding it again is a yes; its only conflict is `proof_key_bound`.
 */
export const sendBindingProof = Effect.fn("DeviceProofKey.sendBindingProof")(function* (input: {
  readonly consoleUrl: string;
  readonly accessToken: string;
  readonly proof: string;
}) {
  const http = yield* HttpClient.HttpClient;
  const status = yield* http
    .execute(
      HttpClientRequest.post(proofKeyUrl(input.consoleUrl)).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.bearerToken(input.accessToken),
        HttpClientRequest.setHeader("DPoP", input.proof),
      ),
    )
    .pipe(
      // The bearer must not follow a redirect elsewhere.
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.map((response) => response.status),
      Effect.timeout(BIND_TIMEOUT),
      Effect.orElseSucceed(() => 0),
    );
  return status >= 200 && status < 300
    ? ("bound" as const)
    : status === 409
      ? ("taken" as const)
      : ("unanswered" as const);
});

/** Keeps Console's answer beside the key; an unanswered binding is asked again later. */
export const recordBinding = Effect.fn("DeviceProofKey.recordBinding")(function* (
  binding: ProofKeyBinding,
) {
  if (binding !== "bound" && binding !== "taken") return;
  const kept = yield* readProofKey();
  if (kept !== null && kept.binding !== binding) {
    yield* writeProofKey({ ...kept, binding }).pipe(Effect.ignore);
  }
});

/**
 * Binds this sign-in's proof key to its device session (`accessToken`), making one first when
 * `fresh` (a new sign-in) or none is kept. `taken` means another was bound first, which only
 * signing in again replaces. Never fails: `unanswered` leaves the key to bind at the next start.
 */
export const bindProofKey = Effect.fn("DeviceProofKey.bind")(function* (input: {
  readonly consoleUrl: string;
  readonly accessToken: string;
  readonly fresh: boolean;
}) {
  const first = yield* bindingProof(input);
  if (!("proof" in first)) return first.binding;
  const binding = yield* sendBindingProof({ ...input, proof: first.proof });
  yield* recordBinding(binding);
  return binding;
});

/** The proof a model call to `url` with `key` carries; none until the key is bound. */
export const modelCallProof = Effect.fn("DeviceProofKey.modelCallProof")(function* (input: {
  readonly method: string;
  readonly url: string;
  readonly key: string;
}) {
  const proofKey = yield* readProofKey();
  if (proofKey?.binding !== "bound") return null;
  return signDpopProof({
    key: proofKey,
    method: input.method,
    url: input.url,
    accessToken: input.key,
    nowMillis: yield* Clock.currentTimeMillis,
  });
});

/** Console bound another key to this sign-in first: only signing in again gets the plan's rate. */
export const proofKeyRefused = readProofKey().pipe(Effect.map((key) => key?.binding === "taken"));

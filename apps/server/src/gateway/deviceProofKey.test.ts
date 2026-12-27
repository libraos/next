import { assert, describe, it } from "@effect/vitest";
import { computeDpopJwkThumbprint, verifyDpopProof } from "@t3tools/shared/dpop";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpClient from "effect/http/HttpClient";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import {
  bindingProof,
  bindProofKey,
  modelCallProof,
  newProofKey,
  PROOF_KEY_SECRET_NAME,
  proofPublicJwk,
  readProofKey,
  recordBinding,
  signDpopProof,
} from "./deviceProofKey.ts";

const CONSOLE = "https://console.libraos.com";
const SESSION_TOKEN = "device-session-token";
const KEY = "lk_next_model_key_0123456789";

const decodeSegment = (segment: string | undefined): Record<string, unknown> =>
  JSON.parse(Buffer.from(segment ?? "", "base64url").toString("utf8"));

function harness(answers: ReadonlyArray<number>) {
  const secrets = new Map<string, Uint8Array>();
  const sent: Array<{ readonly url: string; readonly auth?: string; readonly dpop?: string }> = [];
  let next = 0;
  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      sent.push({
        url: request.url,
        ...(request.headers.authorization ? { auth: request.headers.authorization } : {}),
        ...(request.headers.dpop ? { dpop: request.headers.dpop } : {}),
      });
      const status = answers[Math.min(next++, answers.length - 1)] ?? 500;
      return HttpClientResponse.fromWeb(
        request,
        Response.json(status === 409 ? { error: "proof_key_bound" } : {}, { status }),
      );
    }),
  );
  const store = ServerSecretStore.ServerSecretStore.of({
    get: (name) => Effect.sync(() => Option.fromUndefinedOr(secrets.get(name))),
    set: (name, value) => Effect.sync(() => void secrets.set(name, value)),
    remove: (name) => Effect.sync(() => void secrets.delete(name)),
    create: (name, value) => Effect.sync(() => void secrets.set(name, value)),
    getOrCreateRandom: () => Effect.die("unused"),
  });
  const run = <A, E>(
    effect: Effect.Effect<A, E, ServerSecretStore.ServerSecretStore | HttpClient.HttpClient>,
  ) =>
    effect.pipe(
      Effect.provideService(ServerSecretStore.ServerSecretStore, store),
      Effect.provideService(HttpClient.HttpClient, http),
    );
  return { secrets, sent, run };
}

describe("signDpopProof", () => {
  it("makes an RFC 9449 proof a verifier accepts, bound to the key as sent", () => {
    const key = newProofKey();
    const now = 1_766_000_000_000;
    const url = "https://api.libraos.com/v1/messages?beta=true";
    const proof = signDpopProof({ key, method: "post", url, nowMillis: now, accessToken: KEY });
    const [header, payload] = proof.split(".");
    const head = decodeSegment(header);
    assert.strictEqual(head.typ, "dpop+jwt");
    assert.strictEqual(head.alg, "ES256");
    assert.deepStrictEqual(head.jwk, proofPublicJwk(key));
    assert.notProperty(head.jwk, "d");
    const claims = decodeSegment(payload);
    assert.strictEqual(claims.htm, "POST");
    assert.strictEqual(claims.htu, "https://api.libraos.com/v1/messages");
    assert.strictEqual(claims.iat, Math.floor(now / 1000));
    assert.isString(claims.jti);
    const verified = verifyDpopProof({
      proof,
      method: "POST",
      url,
      nowEpochSeconds: Math.floor(now / 1000),
      expectedThumbprint: computeDpopJwkThumbprint(proofPublicJwk(key)),
      expectedAccessToken: KEY,
    });
    assert.isTrue(verified.ok);
    const other = verifyDpopProof({
      proof,
      method: "POST",
      url,
      nowEpochSeconds: Math.floor(now / 1000),
      expectedAccessToken: `${KEY}x`,
    });
    assert.isFalse(other.ok);
    const again = signDpopProof({ key, method: "POST", url, nowMillis: now, accessToken: KEY });
    assert.notStrictEqual(decodeSegment(again.split(".")[1]).jti, claims.jti);
  });
});

describe("bindProofKey", () => {
  it.effect("a sign-in binds a new key with the sign-in's token and a proof made by it", () =>
    Effect.gen(function* () {
      const { sent, run } = harness([200]);
      const binding = yield* run(
        bindProofKey({ consoleUrl: `${CONSOLE}/`, accessToken: SESSION_TOKEN, fresh: true }),
      );
      assert.strictEqual(binding, "bound");
      assert.strictEqual(sent.length, 1);
      const [request] = sent;
      assert.strictEqual(request?.url, `${CONSOLE}/v1/device/proof-key`);
      assert.strictEqual(request?.auth, `Bearer ${SESSION_TOKEN}`);
      const kept = yield* run(readProofKey());
      assert.strictEqual(kept?.binding, "bound");
      const verified = verifyDpopProof({
        proof: request?.dpop,
        method: "POST",
        url: `${CONSOLE}/v1/device/proof-key`,
        nowEpochSeconds: Math.floor((yield* Clock.currentTimeMillis) / 1000),
        expectedThumbprint: computeDpopJwkThumbprint(proofPublicJwk(kept!)),
      });
      assert.isTrue(verified.ok);
      // Bound keys sign model calls, with `ath` of the key the relay sends.
      const proof = yield* run(
        modelCallProof({ method: "POST", url: "https://api.libraos.com/v1/responses", key: KEY }),
      );
      assert.isTrue(
        verifyDpopProof({
          proof,
          method: "POST",
          url: "https://api.libraos.com/v1/responses",
          nowEpochSeconds: Math.floor((yield* Clock.currentTimeMillis) / 1000),
          expectedAccessToken: KEY,
        }).ok,
      );
    }),
  );

  it.effect("a restart binds the kept key once, and a bound key is not sent again", () =>
    Effect.gen(function* () {
      const { sent, run } = harness([503, 200]);
      // Console did not answer at sign-in: the key stays, unbound, and calls go without a proof.
      assert.strictEqual(
        yield* run(bindProofKey({ consoleUrl: CONSOLE, accessToken: SESSION_TOKEN, fresh: true })),
        "unanswered",
      );
      const first = yield* run(readProofKey());
      assert.isNull(
        yield* run(
          modelCallProof({ method: "POST", url: "https://api.libraos.com/v1/x", key: KEY }),
        ),
      );
      assert.strictEqual(
        yield* run(bindProofKey({ consoleUrl: CONSOLE, accessToken: SESSION_TOKEN, fresh: false })),
        "bound",
      );
      const second = yield* run(readProofKey());
      assert.deepStrictEqual(second?.jwk, first?.jwk);
      const thumbprints = sent.map(
        ({ dpop }) => decodeSegment(dpop?.split(".")[0]).jwk as Record<string, string>,
      );
      assert.deepStrictEqual(thumbprints[0], thumbprints[1]);
      assert.strictEqual(
        yield* run(bindProofKey({ consoleUrl: CONSOLE, accessToken: SESSION_TOKEN, fresh: false })),
        "bound",
      );
      assert.strictEqual(sent.length, 2);
    }),
  );

  it.effect(
    "409 keeps the key unbound: calls go without a proof and settings ask for a sign-in",
    () =>
      Effect.gen(function* () {
        const { sent, run } = harness([409, 200]);
        assert.strictEqual(
          yield* run(
            bindProofKey({ consoleUrl: CONSOLE, accessToken: SESSION_TOKEN, fresh: true }),
          ),
          "taken",
        );
        assert.strictEqual((yield* run(readProofKey()))?.binding, "taken");
        assert.isNull(
          yield* run(
            modelCallProof({ method: "POST", url: "https://api.libraos.com/v1/x", key: KEY }),
          ),
        );
        // A restart does not try again; only a new sign-in makes and binds a new key.
        yield* run(bindProofKey({ consoleUrl: CONSOLE, accessToken: SESSION_TOKEN, fresh: false }));
        assert.strictEqual(sent.length, 1);
        assert.strictEqual(
          yield* run(
            bindProofKey({ consoleUrl: CONSOLE, accessToken: "new-sign-in", fresh: true }),
          ),
          "bound",
        );
        assert.strictEqual((yield* run(readProofKey()))?.binding, "bound");
      }),
  );

  it.effect("a Cloud workspace's server makes a proof for each sign-in that hands it a key", () =>
    Effect.gen(function* () {
      const { sent, run } = harness([200]);
      yield* run(bindProofKey({ consoleUrl: CONSOLE, accessToken: SESSION_TOKEN, fresh: true }));
      const kept = yield* run(readProofKey());
      // Settled: no proof, unless the sign-in may be another than the one it was bound to.
      assert.deepStrictEqual(yield* run(bindingProof({ consoleUrl: CONSOLE, fresh: false })), {
        binding: "bound",
      });
      const again = yield* run(bindingProof({ consoleUrl: CONSOLE, fresh: false, again: true }));
      assert.isTrue("proof" in again);
      const proof = "proof" in again ? again.proof : "";
      assert.deepStrictEqual(decodeSegment(proof.split(".")[0]).jwk, proofPublicJwk(kept!));
      // The computer holding the workspace's sign-in sends it; the answer is kept inside.
      yield* run(recordBinding("taken"));
      assert.strictEqual((yield* run(readProofKey()))?.binding, "taken");
      assert.strictEqual(sent.length, 1);
    }),
  );

  it.effect("the private key stays in the secret store, never in what is sent", () =>
    Effect.gen(function* () {
      const { secrets, sent, run } = harness([200]);
      yield* run(bindProofKey({ consoleUrl: CONSOLE, accessToken: SESSION_TOKEN, fresh: true }));
      const kept = yield* run(readProofKey());
      assert.isTrue(secrets.has(PROOF_KEY_SECRET_NAME));
      const d = kept?.jwk.d ?? "";
      assert.isAbove(d.length, 0);
      for (const request of sent) {
        assert.notInclude(JSON.stringify(request), d);
      }
    }),
  );
});

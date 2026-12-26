// oxlint-disable effecttsgo/node-builtin-import -- the relay router takes plain callbacks, outside Effect.
import * as NodeCrypto from "node:crypto";

import type { DeviceSocketFactory } from "@t3tools/relay-session/device";
import {
  createRelayRouter,
  type RelayRefusal,
  type StoredRelayRoute,
} from "@t3tools/relay-session/deviceRouter";
import {
  RELAY_OWN_DEVICE_PATH,
  relayBaseUrl,
  relayHostLabel,
  relayHostLabelOfUrl,
  type RelayRoute,
} from "@t3tools/relay-session/route";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { loadUndici } from "../../outboundHttp.ts";
import { forkParked } from "../../serverActivation.ts";

// This server as a device of a cloud workspace's relay host (core#2172). A workspace has no address
// but its relay one, which only a relay device reaches, so moving a chat there needs a device key
// and token of this server's own. They stay in the secret store: never in a log, an error, an RPC
// answer or the renderer, which has its own.

const PEER_RELAY_KEYS_SECRET = "peer-relay-keys";

const PeerRelayKey = Schema.Struct({
  environmentId: Schema.String,
  /** The LibraOS account the workspace is of. */
  account: Schema.String,
  route: Schema.Struct({
    relayUrl: Schema.String,
    hostId: Schema.String,
    hostKey: Schema.String,
    deviceToken: Schema.String,
  }),
  deviceSecretKey: Schema.Uint8ArrayFromBase64Url,
  /** Until the workspace let the key in once. */
  pairingCode: Schema.optionalKey(Schema.String),
  /** Out of use here, and kept only until the workspace dropped it. */
  revoke: Schema.optionalKey(Schema.Literal(true)),
});
type PeerRelayKey = typeof PeerRelayKey.Type;
const PeerRelayKeys = Schema.fromJsonString(Schema.Array(PeerRelayKey));
const decodeKeys = Schema.decodeUnknownEffect(PeerRelayKeys);
const encodeKeys = Schema.encodeEffect(PeerRelayKeys);

export class PeerRelayError extends Schema.TaggedError<PeerRelayError>()("PeerRelayError", {
  reason: Schema.Literals(["device-limit", "not-allowed", "refused", "unreachable", "storage"]),
}) {
  override get message(): string {
    return `The workspace's relay key could not be used (${this.reason}).`;
  }
}

export class PeerRelay extends Context.Service<
  PeerRelay,
  {
    /** The workspaces this server holds a key in use for, each at its relay address. */
    readonly held: Effect.Effect<
      ReadonlyArray<{
        readonly environmentId: string;
        readonly account: string;
        readonly url: string;
      }>
    >;
    /** Whether the workspace at this relay address lets this server's key in now. */
    readonly admitted: (url: string) => Effect.Effect<boolean, PeerRelayError>;
    /** Becomes a device of the workspace; a key it doesn't let in is not kept. */
    readonly pair: (input: {
      readonly environmentId: string;
      readonly account: string;
      readonly route: RelayRoute;
      readonly pairingCode: string;
    }) => Effect.Effect<void, PeerRelayError>;
    /** Stops using the key of a relay address, and has the workspace drop it, retried until done. */
    readonly revoke: (url: string) => Effect.Effect<void>;
    /** Sends requests for relay addresses through the relay, and every other one to `fallback`. */
    readonly fetch: (fallback: typeof globalThis.fetch) => typeof globalThis.fetch;
  }
>()("t3/agentd/relay/peerRelay") {}

const randomBytes = (length: number) => new Uint8Array(NodeCrypto.randomBytes(length));

const storedRoute = ({ route, deviceSecretKey, pairingCode }: PeerRelayKey): StoredRelayRoute => ({
  route,
  deviceSecretKey,
  ...(pairingCode === undefined ? {} : { pairingCode }),
});

const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
  const { WebSocket } = loadUndici();
  const connect: DeviceSocketFactory = (url, protocols, { headers }) =>
    new WebSocket(url, {
      protocols: [...protocols],
      headers,
    }) as unknown as ReturnType<DeviceSocketFactory>;

  // No failure here carries its cause: a stored or decoded value holds device tokens.
  const read = secrets.get(PEER_RELAY_KEYS_SECRET).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeed([]),
        onSome: (bytes) => decodeKeys(new TextDecoder().decode(bytes)),
      }),
    ),
    Effect.catch(() =>
      Effect.logWarning("The relay keys of cloud workspaces could not be read").pipe(Effect.as([])),
    ),
  );
  const keys = yield* Ref.make<ReadonlyArray<PeerRelayKey>>(yield* read);
  const lock = yield* Semaphore.make(1);
  const write = Effect.fn("PeerRelay.write")(function* (
    change: (keys: ReadonlyArray<PeerRelayKey>) => ReadonlyArray<PeerRelayKey>,
  ) {
    const next = change(yield* Ref.get(keys));
    const text = yield* encodeKeys(next);
    yield* secrets.set(PEER_RELAY_KEYS_SECRET, new TextEncoder().encode(text));
    yield* Ref.set(keys, next);
  });
  const update = (change: Parameters<typeof write>[0]) =>
    write(change).pipe(
      lock.withPermit,
      Effect.uninterruptible,
      Effect.mapError(
        // oxlint-disable-next-line t3code/require-error-cause -- the cause can hold device tokens
        () => new PeerRelayError({ reason: "storage" }),
      ),
    );

  const labelOf = (key: PeerRelayKey) => relayHostLabel(key.route.hostId);
  const inUse = (label: string | null) =>
    Ref.get(keys).pipe(
      Effect.map((all) => all.find((key) => key.revoke !== true && labelOf(key) === label) ?? null),
    );
  const sameToken = (a: PeerRelayKey, b: PeerRelayKey) =>
    a.route.deviceToken === b.route.deviceToken;

  // Why the relay or a workspace refused this server last, by host label.
  const refusals = new Map<string, RelayRefusal>();
  const router = createRelayRouter({
    load: (label) =>
      runPromise(inUse(label).pipe(Effect.map((key) => (key === null ? null : storedRoute(key))))),
    onPaired: (label) =>
      runPromise(
        update((all) =>
          all.map((key) => {
            if (key.revoke === true || labelOf(key) !== label) return key;
            const { pairingCode: _spent, ...paired } = key;
            return paired;
          }),
        ).pipe(Effect.ignore),
      ),
    onOpened: (label) => refusals.delete(label),
    onRefused: (label, reason) => refusals.set(label, reason),
    connect,
    randomBytes,
  });
  yield* Effect.addFinalizer(() => Effect.sync(router.closeAll));

  const admitted: PeerRelay["Service"]["admitted"] = Effect.fn("PeerRelay.admitted")(
    function* (url) {
      const label = relayHostLabelOfUrl(url);
      if (label === null || (yield* inUse(label)) === null) return false;
      refusals.delete(label);
      const status = yield* Effect.promise((signal) =>
        router
          .fetch(globalThis.fetch)(`https://${new URL(url).host}/.well-known/t3/environment`, {
            signal,
          })
          .then(
            (response) => response.status,
            () => null,
          ),
      );
      if (status !== null && status !== 401) return true;
      const reason = refusals.get(label);
      if (status === 401 || reason === "unauthorized") return false;
      return yield* new PeerRelayError({ reason: reason ?? "unreachable" });
    },
  );

  /** One try to have the workspace drop the key; true once it is gone there. */
  const revokeThere = (key: PeerRelayKey) =>
    Effect.promise(async () => {
      // A router of its own: the one in use may hold a newer key of the same workspace.
      const own = createRelayRouter({
        load: async () => storedRoute(key),
        onPaired: () => {},
        connect,
        randomBytes,
      });
      try {
        const url = new URL(RELAY_OWN_DEVICE_PATH, relayBaseUrl(key.route));
        const { status } = await own.fetch(globalThis.fetch)(url, { method: "DELETE" });
        // 401: the workspace or the relay knows the key no more, as when the workspace is removed.
        return status === 204 || status === 401;
      } catch {
        return false;
      } finally {
        own.closeAll();
      }
    });
  const revoking = yield* FiberMap.make<string>();
  const revokeUntilGone = Effect.fn("PeerRelay.revokeUntilGone")(function* (key: PeerRelayKey) {
    for (let delay = 1; !(yield* revokeThere(key)); delay = Math.min(delay * 2, 300))
      yield* Effect.sleep(Duration.seconds(delay));
    yield* update((all) => all.filter((each) => !sameToken(each, key)));
  });
  const startRevoking = (key: PeerRelayKey) =>
    FiberMap.run(revoking, key.route.deviceToken, revokeUntilGone(key).pipe(Effect.ignore), {
      onlyIfMissing: true,
    });
  const markRevoked = Effect.fn("PeerRelay.markRevoked")(function* (label: string) {
    const key = yield* inUse(label);
    if (key === null) return;
    yield* update((all) =>
      all.map((each) => (sameToken(each, key) ? { ...each, revoke: true as const } : each)),
    ).pipe(Effect.ignore);
    router.forget(label);
    yield* startRevoking(key);
  });
  yield* forkParked(
    Ref.get(keys).pipe(
      Effect.flatMap((all) =>
        Effect.forEach(
          all.filter((key) => key.revoke === true),
          startRevoking,
          { discard: true },
        ),
      ),
    ),
  );

  return PeerRelay.of({
    held: Ref.get(keys).pipe(
      Effect.map((all) =>
        all.flatMap(({ revoke, environmentId, account, route }) =>
          revoke === true ? [] : [{ environmentId, account, url: relayBaseUrl(route) }],
        ),
      ),
    ),
    admitted,
    pair: Effect.fn("PeerRelay.pair")(function* ({ route, ...input }) {
      const label = relayHostLabel(route.hostId);
      if (label === null) return yield* new PeerRelayError({ reason: "refused" });
      const { relayUrl, hostId, hostKey, deviceToken } = route;
      const key: PeerRelayKey = {
        ...input,
        route: { relayUrl, hostId, hostKey, deviceToken },
        deviceSecretKey: randomBytes(32),
      };
      const drop = update((all) => all.filter((each) => !sameToken(each, key))).pipe(Effect.ignore);
      // One key in use for each workspace; the one before it is no longer let in.
      yield* update((all) => [
        ...all.filter((each) => each.revoke === true || labelOf(each) !== label),
        key,
      ]);
      router.forget(label);
      const paired = yield* admitted(relayBaseUrl(route)).pipe(
        Effect.tapError(({ reason }) =>
          // Without an answer the workspace may hold the key all the same.
          reason === "unreachable" ? markRevoked(label) : drop,
        ),
        Effect.onInterrupt(() => markRevoked(label)),
      );
      if (paired) return;
      yield* drop;
      return yield* new PeerRelayError({ reason: "refused" });
    }),
    revoke: Effect.fn("PeerRelay.revoke")(function* (url) {
      const label = relayHostLabelOfUrl(url);
      if (label !== null) yield* markRevoked(label);
    }, Effect.uninterruptible),
    fetch: router.fetch,
  });
});

export const layer = Layer.effect(PeerRelay, make);

/** The HTTP client for calls to linked peers, which also reaches those at a relay address. */
export const layerHttpClient = Layer.effect(
  HttpClient.HttpClient,
  Effect.gen(function* () {
    const relay = yield* PeerRelay;
    return HttpClient.transform(yield* HttpClient.HttpClient, (response) =>
      Effect.flatMap(FetchHttpClient.Fetch, (fetch) =>
        Effect.provideService(response, FetchHttpClient.Fetch, relay.fetch(fetch)),
      ),
    );
  }),
);

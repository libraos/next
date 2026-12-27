// oxlint-disable effecttsgo/node-builtin-import -- Effect's Crypto has no constant-time compare.
import * as NodeCrypto from "node:crypto";

import { libraosGatewayOrigin } from "@t3tools/contracts/libraosGateway";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

// Where the LibraOS agents' model calls go while the loopback relay runs (libraosModelRelay.ts),
// and the tokens it takes. One relay per server process, as the Gateway's origin is per process.

const TOKEN_PREFIX = "lnr_";

const digest = (token: string) => NodeCrypto.createHash("sha256").update(token).digest();

/** The tokens agents hold now; each is dropped when the agent it was made for ends. */
export class RelayTokens {
  readonly #live = new Set<Buffer>();

  mint(): { readonly token: string; readonly drop: () => void } {
    const token = `${TOKEN_PREFIX}${NodeCrypto.randomBytes(32).toString("base64url")}`;
    const held = digest(token);
    this.#live.add(held);
    return { token, drop: () => this.#live.delete(held) };
  }

  /** Compares with every live token in constant time, so timing tells nothing of any of them. */
  has(token: string): boolean {
    const presented = digest(token);
    let found = false;
    for (const held of this.#live) {
      if (NodeCrypto.timingSafeEqual(held, presented)) found = true;
    }
    return found;
  }
}

export interface LiveRelay {
  readonly origin: string;
  readonly tokens: RelayTokens;
  /** The connected key, read at each call. */
  readonly key: () => Promise<string | null>;
}

let live: LiveRelay | null = null;

/** For the relay's layer: on while it listens, off when it stops. */
export const setLiveRelay = (relay: LiveRelay | null) => {
  live = relay;
};
export const liveRelay = (): LiveRelay | null => live;

/** The relay's base, `http://127.0.0.1:<port>`, while it runs. */
export const libraosRelayOrigin = (): string | null => live?.origin ?? null;

/** Shaped like a relay token; whether one is live is the relay's to say. */
export const isRelayToken = (value: string | undefined): value is string =>
  value?.startsWith(TOKEN_PREFIX) === true;

/** The connected key for a live token, for an agent nothing can point at the relay. */
export const relayTokenKey = (token: string): Effect.Effect<string | undefined> =>
  Effect.suspend(() => {
    const relay = live;
    if (relay === null || !relay.tokens.has(token)) return Effect.undefined;
    return Effect.promise(relay.key).pipe(Effect.map((key) => key ?? undefined));
  });

/** The Gateway's origin for the relay's, so an agent calling the relay reads as at the Gateway. */
export const throughRelay = <A extends string | undefined>(origin: A): A | string =>
  origin !== undefined && live !== null && origin === live.origin ? libraosGatewayOrigin() : origin;

/** Where the LibraOS agents send calls: the relay while it runs, else the Gateway itself. */
export const libraosAgentOrigin = (): string => live?.origin ?? libraosGatewayOrigin();

/**
 * A token for one agent, taken until `Scope` closes; null without a running relay, so the agent
 * keeps calling the Gateway with the key as before.
 */
export const mintRelayToken: Effect.Effect<
  { readonly origin: string; readonly token: string } | null,
  never,
  Scope.Scope
> = Effect.suspend(() => {
  const relay = live;
  if (relay === null) return Effect.succeed(null);
  return Effect.acquireRelease(
    Effect.sync(() => relay.tokens.mint()),
    (minted) => Effect.sync(minted.drop),
  ).pipe(Effect.map((minted) => ({ origin: relay.origin, token: minted.token })));
});

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

// This computer's relay host, as `libraos relay status|devices|revoke` show and change it.

export const RelayHostDevice = Schema.Struct({
  deviceId: Schema.String,
  label: Schema.String,
  /** ISO time it was paired. */
  addedAt: Schema.String,
  /** ISO time it last opened a session through the relay; null when never seen since pairing. */
  lastConnectedAt: Schema.NullOr(Schema.String),
  /** "account": a phone signed in to the owner's LibraOS account; "paired": paired with a code. */
  kind: Schema.Literals(["paired", "account"]).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("paired" as const)),
  ),
});
export type RelayHostDevice = typeof RelayHostDevice.Type;

/** An account phone that asked to reach this computer while new devices need approval. */
export const RelayHostPendingDevice = Schema.Struct({
  deviceId: Schema.String,
  label: Schema.String,
  /** ISO time it last asked. */
  requestedAt: Schema.String,
});
export type RelayHostPendingDevice = typeof RelayHostPendingDevice.Type;

export const RelayHostStatus = Schema.Struct({
  /** Null when this computer is not connected to a relay. */
  relay: Schema.NullOr(
    Schema.Struct({
      relayUrl: Schema.String,
      hostId: Schema.NullOr(Schema.String),
      /** Whether the server has its control socket to the relay open. */
      online: Schema.Boolean,
      /** The relay refused it because the person's plans don't include remote access. */
      notAllowed: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
      /** The relay refuses this computer's token: removed from the account, or signed out there. */
      removed: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
      /** The LibraOS Console's relay, turned on with a LibraOS sign-in; else one connected by hand. */
      libraos: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
      /** The person turned remote access off here; it stays off across sign-in until turned on. */
      off: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
    }),
  ),
  devices: Schema.Array(RelayHostDevice),
  pending: Schema.Array(RelayHostPendingDevice).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
  /** New account phones wait for a one-tap approval here instead of getting in at once. */
  requireApproval: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
});
export type RelayHostStatus = typeof RelayHostStatus.Type;

export const RelayHostRevokeInput = Schema.Struct({
  deviceId: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
});
export type RelayHostRevokeInput = typeof RelayHostRevokeInput.Type;

export const RelayHostApproveInput = RelayHostRevokeInput;
export type RelayHostApproveInput = typeof RelayHostApproveInput.Type;

export const RelayHostSetOffInput = Schema.Struct({ off: Schema.Boolean });
export type RelayHostSetOffInput = typeof RelayHostSetOffInput.Type;

export const RelayHostSetRequireApprovalInput = Schema.Struct({ requireApproval: Schema.Boolean });
export type RelayHostSetRequireApprovalInput = typeof RelayHostSetRequireApprovalInput.Type;

export const RelayHostRevokeResult = Schema.Struct({
  keyRemoved: Schema.Boolean,
  /** Null when the relay revoked the device's token or none is connected; else why it did not. */
  relayFailure: Schema.NullOr(Schema.String),
  status: RelayHostStatus,
});
export type RelayHostRevokeResult = typeof RelayHostRevokeResult.Type;

export class RelayHostError extends Schema.TaggedError<RelayHostError>()("RelayHostError", {
  message: Schema.String,
}) {}

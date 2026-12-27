import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PeerLinkError } from "@t3tools/contracts/peerLink";
import { relayBaseUrl, type RelayRoute } from "@t3tools/relay-session/route";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { ACCOUNT_SECRET_NAME, parseStoredAccount } from "../gateway/deviceSignIn.ts";
import * as LibraosGateway from "../gateway/LibraosGateway.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import { forkParked } from "../serverActivation.ts";
import * as PeerRelay from "./relay/peerRelay.ts";

/** What a workspace's server hands out for one device: its relay route and a one-time code. */
export interface WorkspacePairing {
  readonly route: RelayRoute;
  readonly pairingCode: string;
}

export const accountIdOf = (account: { readonly tenantId: string; readonly email: string }) =>
  `${account.tenantId}:${account.email.toLowerCase()}`;

/**
 * This server's link to a cloud workspace, for moving a chat there (core#2172): made when one
 * moves, reused by the next, and gone here and there with the workspace or the LibraOS account.
 * It is one way: the workspace gets nothing it could reach this computer with.
 */
export class WorkspacePeerLink extends Context.Service<
  WorkspacePeerLink,
  {
    /** Makes sure of the link; `pairing` is asked for only when a new one is needed. */
    readonly ensure: <E>(
      workspace: {
        readonly environmentId: string;
        readonly hostId: string;
        readonly account: string;
        readonly name: string;
      },
      pairing: Effect.Effect<WorkspacePairing, E>,
    ) => Effect.Effect<void, E | PeerLinkError | PeerRelay.PeerRelayError>;
    /** Ends it, as the workspace is removed or disconnected. */
    readonly drop: (environmentId: string) => Effect.Effect<void>;
  }
>()("t3/agentd/WorkspacePeerLink") {}

const make = Effect.gen(function* () {
  const links = yield* PeerLinks.PeerLinks;
  const relay = yield* PeerRelay.PeerRelay;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const gateway = yield* LibraosGateway.LibraosGateway;

  /** Revokes this server's keys of the workspace, but for one at `keep`. */
  const revokeKeys = (environmentId: string, keep: string | null) =>
    relay.held.pipe(
      Effect.flatMap((held) =>
        Effect.forEach(
          held.filter((key) => key.environmentId === environmentId && key.url !== keep),
          (key) => relay.revoke(key.url),
          { discard: true },
        ),
      ),
    );

  const drop: WorkspacePeerLink["Service"]["drop"] = (environmentId) =>
    links.unlink(EnvironmentId.make(environmentId)).pipe(
      Effect.asVoid,
      Effect.catch((error) =>
        Effect.logWarning("A cloud workspace's link could not be removed", {
          environmentId,
          reason: error.reason,
        }),
      ),
      // A key can be there without a link, as when the link failed after the workspace took it.
      Effect.andThen(revokeKeys(environmentId, null)),
    );

  /** Drops the links of an account that isn't the one signed in here now. */
  const dropOthers = Effect.gen(function* () {
    const held = yield* relay.held;
    if (held.length === 0) return;
    const raw = yield* secrets.get(ACCOUNT_SECRET_NAME);
    const account = Option.isNone(raw)
      ? null
      : parseStoredAccount(new TextDecoder().decode(raw.value));
    const current = account?.tenantId
      ? accountIdOf({ tenantId: account.tenantId, email: account.email })
      : null;
    yield* Effect.forEach(
      held.filter((each) => each.account !== current),
      (each) => drop(each.environmentId),
      { discard: true },
    );
    // An account that can't be read is not a sign-out.
  }).pipe(Effect.ignore);
  const changes = yield* gateway.subscribeAccountChanges;
  yield* forkParked(
    dropOthers.pipe(
      Effect.andThen(PubSub.take(changes).pipe(Effect.andThen(dropOthers), Effect.forever)),
    ),
  );

  return WorkspacePeerLink.of({
    ensure: Effect.fn("WorkspacePeerLink.ensure")(function* (workspace, pairing) {
      const url = relayBaseUrl({ hostId: workspace.hostId }).replace(/\/$/, "");
      const environmentId = EnvironmentId.make(workspace.environmentId);
      // One key for each workspace, also when it came back as a new relay host.
      yield* revokeKeys(environmentId, relayBaseUrl({ hostId: workspace.hostId }));
      const admitted = yield* relay.admitted(url);
      const kept = Option.getOrNull(yield* links.get(environmentId));
      if (
        admitted &&
        kept !== null &&
        kept.access === "full-access" &&
        kept.lastError === null &&
        kept.urls.includes(url) &&
        DateTime.isGreaterThan(kept.expiresAt, yield* DateTime.now)
      )
        return;
      const { route, pairingCode } = yield* pairing;
      if (!admitted)
        yield* relay.pair({
          environmentId: workspace.environmentId,
          account: workspace.account,
          route,
          pairingCode,
        });
      yield* links.link({
        url,
        pairingCode,
        // The chat keeps its own mode there, which a lower link would limit.
        access: "full-access",
        expectedEnvironmentId: environmentId,
        expectedLabel: workspace.name,
      });
    }),
    drop,
  });
});

export const layer = Layer.effect(WorkspacePeerLink, make);

import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthAccessWriteScope,
  type AuthPairingCredentialResult,
  AuthStandardClientScopes,
} from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { authEnvironment } from "~/state/auth";
import { desktopNetworkAccessStateAtom } from "~/state/desktopNetworkAccess";
import { useEnvironmentHttpBaseUrl } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { cn } from "~/lib/utils";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../../ui/button";
import { QRCodeSvg } from "../../ui/qr-code";
import { type PairingCodeFailure, pairingCodeFailure, phonePairingUrl } from "./phonePairing";

/** A new code this long before the shown one ends, so a scan in progress still pairs. */
const RENEW_BEFORE_MS = 30_000;

type Shown =
  | { readonly kind: "making" }
  | { readonly kind: "code"; readonly code: AuthPairingCredentialResult }
  /** The code ended while the page was not looked at; no new one is made until asked. */
  | { readonly kind: "ended" }
  | { readonly kind: "failed"; readonly reason: PairingCodeFailure };

/**
 * The code a phone scans to reach this computer, made when the page opens and renewed before it
 * ends. The code carries the route, so the page mounts this anew (by `key`) when remote access
 * turns on or off. `relayOn`: remote access is on, so a code without the route lacks it only
 * because LibraOS did not add it this time.
 */
export function PhonePairingCode({
  environmentId,
  relayOn,
}: {
  readonly environmentId: EnvironmentId;
  readonly relayOn: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const canPair = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const createPairingCredential = useAtomCommand(authEnvironment.createPairingCredential, {
    reportFailure: false,
  });
  const serverUrl = useEnvironmentHttpBaseUrl(environmentId);
  const network = useEnvironmentQuery(
    typeof window !== "undefined" && window.desktopBridge ? desktopNetworkAccessStateAtom : null,
    m,
  );
  const [shown, setShown] = useState<Shown>({ kind: "making" });
  const attempt = useRef(0);

  const make = useEffectEvent(async () => {
    const mine = ++attempt.current;
    const result = await createPairingCredential({
      environmentId,
      input: { label: gt`Phone`, scopes: [...AuthStandardClientScopes] },
    });
    if (mine !== attempt.current) return;
    setShown(
      result._tag === "Success"
        ? { kind: "code", code: result.value }
        : { kind: "failed", reason: pairingCodeFailure(squashAtomCommandFailure(result)) },
    );
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the code is a credential the server makes; one is asked for when the page opens
  useEffect(() => {
    if (!canPair) return;
    void make();
    return () => {
      attempt.current += 1;
    };
  }, [canPair]);
  const makeAnother = () => {
    setShown({ kind: "making" });
    void make();
  };

  const endsAt = shown.kind === "code" ? DateTime.toEpochMillis(shown.code.expiresAt) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the server ends a code on its own clock; a timer replaces it while someone may be looking
  useEffect(() => {
    if (endsAt === null) return;
    const timer = window.setTimeout(
      () => {
        if (document.visibilityState === "visible") void make();
        else setShown({ kind: "ended" });
      },
      Math.max(0, endsAt - RENEW_BEFORE_MS - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [endsAt]);

  if (!canPair) {
    return (
      <p className="text-sm text-muted-foreground">
        <T>This connection cannot add a phone to this computer.</T>
      </p>
    );
  }
  const url =
    shown.kind === "code"
      ? phonePairingUrl({
          endpoints: network.data?.advertisedEndpoints ?? [],
          serverUrl,
          credential: shown.code.credential,
          relay: shown.code.relay,
        })
      : null;

  return (
    <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
      <div
        className={cn(
          "flex size-44 shrink-0 items-center justify-center rounded-lg p-2",
          url !== null ? "bg-white" : "border border-border bg-muted/30",
        )}
        aria-busy={shown.kind === "making"}
      >
        {url !== null ? (
          <QRCodeSvg
            value={url}
            size={160}
            level="M"
            marginSize={1}
            title={gt`Code to connect a phone to this computer`}
          />
        ) : shown.kind === "ended" || shown.kind === "failed" ? (
          <Button size="sm" variant="outline" onClick={makeAnother}>
            <T>Show a new code</T>
          </Button>
        ) : shown.kind === "making" ? (
          <span className="text-xs text-muted-foreground">
            <T>Making a code…</T>
          </span>
        ) : null}
      </div>
      <div className="space-y-2 text-sm">
        {shown.kind === "failed" ? (
          <p role="alert" className="wrap-anywhere text-destructive">
            {shown.reason === "tooMany"
              ? gt`Too many codes were made in a short time. Wait a minute, then show a new code.`
              : shown.reason === "notAllowed"
                ? gt`This connection cannot add a phone to this computer.`
                : shown.reason === "unreachable"
                  ? gt`This app lost its connection to this computer, so no code was made. Show a new code once it is back.`
                  : gt`The code could not be made. Show a new code to try again.`}
          </p>
        ) : shown.kind === "code" && url === null ? (
          <p role="status">
            {relayOn ? (
              <T>
                LibraOS did not add the route from other networks to this code this time. Show a new
                code in a minute, or turn on Network access in Environments to connect on this
                network.
              </T>
            ) : (
              <T>
                A phone needs remote access or this network to connect. Turn on remote access below,
                or turn on Network access in Environments to connect on this network.
              </T>
            )}
          </p>
        ) : (
          <>
            <p className="font-medium text-foreground">
              <T>Scan this code with the LibraOS app on your phone.</T>
            </p>
            <p className="text-muted-foreground">
              {shown.kind === "code" && shown.code.relay === undefined && relayOn ? (
                <T>
                  It connects while the phone is on this network: LibraOS did not add the route from
                  other networks this time. Show a new code in a minute to add it.
                </T>
              ) : shown.kind === "code" && shown.code.relay === undefined ? (
                <T>
                  It connects while the phone is on this network. Turn on remote access below to
                  reach this computer from anywhere.
                </T>
              ) : (
                <T>
                  It connects from anywhere, end-to-end encrypted, and uses this network directly
                  when the phone is on it. The code is replaced every few minutes.
                </T>
              )}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

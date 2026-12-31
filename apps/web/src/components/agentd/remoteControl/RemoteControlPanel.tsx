import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { RelayHostStatus } from "@t3tools/contracts/relayHost";
import { T, useGT, useMessages, Var } from "gt-react";
import { useEffect, useEffectEvent, useRef } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { configuredHostedAppUrl } from "~/hostedPairing";
import {
  openLibraosSignInPage,
  useLibraosGateway,
  useLibraosSignIn,
} from "~/lib/libraosGatewayState";
import { useRelayHostCommands, useRelayHostStatus } from "~/lib/relayHostState";
import { desktopNetworkAccessStateAtom } from "~/state/desktopNetworkAccess";
import { useEnvironmentHttpBaseUrl } from "~/state/environments";
import { useManagedPolicy } from "~/state/managedPolicy";
import { useEnvironmentQuery } from "~/state/query";
import { Button } from "../../ui/button";
import { QRCodeSvg } from "../../ui/qr-code";
import { TurnOnRemoteAccess } from "../relay/LibraosRemoteAccess";
import { RelayPlanNotice } from "../relay/RelayPlanNotice";
import {
  phoneThreadLink,
  type RemoteControlAction,
  remoteControlStep,
  webThreadLink,
} from "./remoteControl.logic";

/**
 * What `/remote-control` shows in the thread: it turns remote access on or off with the same
 * calls as Settings → Phone, signs in first when needed, and shows the code and links that open
 * this thread on a phone or the web.
 */
export function RemoteControlPanel({
  environmentId,
  threadId,
  action,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly action: RemoteControlAction;
}) {
  const gt = useGT();
  const m = useMessages();
  const query = useRelayHostStatus(environmentId);
  const { canChange, setOff } = useRelayHostCommands(environmentId);
  const gateway = useLibraosGateway(environmentId);
  const signIn = useLibraosSignIn(environmentId);
  const policyDenial = managedCapabilityDenial(useManagedPolicy(environmentId), "remoteClients", m);
  const status = query.data;
  const account = gateway.data?.account ?? null;
  const step =
    status === null || gateway.data === null
      ? null
      : remoteControlStep({ action, relay: status.relay, signedIn: account !== null });

  const switched = useRef(false);
  const flip = useEffectEvent((off: boolean) => {
    if (switched.current || !canChange) return;
    switched.current = true;
    void setOff({ environmentId, input: { off } });
  });
  const switchOff = step?.kind === "switch" ? step.off : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the command acts once the server says what remote access is now, as a click on the Phone page's switch would
  useEffect(() => {
    if (switchOff !== null) flip(switchOff);
  }, [switchOff]);

  const signedInNow = useEffectEvent(() => {
    signIn.finish();
    query.refresh();
  });
  const signInDone = signIn.view?.kind === "done";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sign-in is approved in the browser; the panel reads remote access again once the server answers
  useEffect(() => {
    if (signInDone) signedInNow();
  }, [signInDone]);

  if (query.error !== null && status === null) {
    return (
      <p role="alert" className="text-destructive">
        {gt`The relay settings could not be read: ${{ error: query.error }}`}
      </p>
    );
  }
  if (!query.isPending && status === null) {
    return <T>This connection cannot view this computer&apos;s relay or its devices.</T>;
  }
  if (status === null || step === null) {
    return (
      <p aria-busy="true" className="text-muted-foreground">
        <T>Reading the relay settings…</T>
      </p>
    );
  }
  if (policyDenial !== undefined) return <p>{policyDenial}</p>;

  if (step.kind === "signIn") {
    const view = signIn.view;
    return (
      <div className="space-y-2" aria-live="polite">
        <p>
          <T>Sign in to LibraOS first. Signing in turns on remote access for this computer.</T>
        </p>
        {view?.kind === "waiting" ? (
          <>
            <p role="status">
              <T>
                Approve in your browser to turn on remote access. Check that the page shows{" "}
                <span className="font-mono font-semibold">
                  <Var>{view.signIn.userCode}</Var>
                </span>
                .
              </T>
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="xs"
                onClick={() => openLibraosSignInPage(view.signIn.verificationUriComplete)}
              >
                <T>Continue in browser</T>
              </Button>
              <Button size="xs" variant="ghost" onClick={() => void signIn.cancel()}>
                <T>Cancel</T>
              </Button>
            </div>
          </>
        ) : (
          <>
            {view?.kind === "failed" ? (
              <p role="alert" className="wrap-anywhere text-destructive">
                {view.error}
              </p>
            ) : null}
            <Button
              size="xs"
              disabled={!signIn.canChange || view?.kind === "starting"}
              onClick={() => void signIn.start()}
            >
              <T>Sign in to LibraOS</T>
            </Button>
          </>
        )}
      </div>
    );
  }

  const relay = status.relay;
  if (relay === null || step.kind === "register") {
    return (
      <div className="space-y-2">
        <p className="font-medium text-foreground">{gt`Remote access is off`}</p>
        {action === "on" ? (
          <TurnOnRemoteAccess environmentId={environmentId} onTurnedOn={query.refresh} />
        ) : (
          <TypeToTurnOn />
        )}
      </div>
    );
  }
  return (
    <RemoteAccessShown
      environmentId={environmentId}
      threadId={threadId}
      relay={relay}
      email={account?.email || null}
    />
  );
}

function RemoteAccessShown({
  environmentId,
  threadId,
  relay,
  email,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly relay: NonNullable<RelayHostStatus["relay"]>;
  readonly email: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const serverUrl = useEnvironmentHttpBaseUrl(environmentId);
  const network = useEnvironmentQuery(
    typeof window !== "undefined" && window.desktopBridge ? desktopNetworkAccessStateAtom : null,
    m,
  );
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const ref = { environmentId, threadId };
  const phoneLink = phoneThreadLink(ref);
  const webLink = webThreadLink({
    ref,
    hostedAppUrl: configuredHostedAppUrl(),
    endpoints: network.data?.advertisedEndpoints ?? [],
    serverUrl,
  });
  const state = relay.off
    ? gt`Off`
    : relay.online
      ? gt`Connected`
      : relay.notAllowed
        ? gt`Not allowed`
        : relay.removed
          ? gt`Removed`
          : gt`Not connected`;

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <p>
          <span className="font-medium text-foreground">
            {relay.libraos ? gt`Remote access through LibraOS` : gt`Relay`}
          </span>
          {": "}
          <span
            role="status"
            className={
              relay.online
                ? "text-success-foreground"
                : relay.notAllowed || relay.removed
                  ? "text-destructive"
                  : "text-muted-foreground"
            }
          >
            {state}
          </span>
        </p>
        {email === null ? null : (
          <p className="text-muted-foreground">
            <T>
              Signed in as{" "}
              <span className="font-medium text-foreground">
                <Var>{email}</Var>
              </span>
            </T>
          </p>
        )}
        {relay.off && relay.libraos ? (
          <>
            <p className="text-muted-foreground">
              {gt`Remote access is off on this computer. Phones reach it only on this network, and it stays off when you sign in again.`}
            </p>
            <TypeToTurnOn />
          </>
        ) : relay.notAllowed && relay.libraos ? (
          <RelayPlanNotice />
        ) : !relay.online && !relay.removed ? (
          <p className="text-muted-foreground">
            {gt`The server is not connected to the relay right now. It retries on its own while it runs.`}
          </p>
        ) : null}
        {!relay.libraos ? (
          <p className="text-muted-foreground">
            <T>
              This computer uses its own relay. To use LibraOS instead, disconnect it with{" "}
              <code>libraos relay disconnect</code>.
            </T>
          </p>
        ) : null}
      </div>
      {relay.off ? null : (
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <div className="shrink-0 rounded-lg bg-white p-2">
            <QRCodeSvg
              value={phoneLink}
              size={128}
              level="M"
              marginSize={1}
              title={gt`Code to open this thread on a phone`}
            />
          </div>
          <div className="min-w-0 space-y-2">
            <p>
              <T>
                Scan it with your phone to open this thread in the LibraOS app. The phone needs to
                be signed in to the same LibraOS account, or connected in Settings → Phone.
              </T>
            </p>
            <p className="flex flex-wrap items-center gap-2">
              <code className="break-all text-xs">{phoneLink}</code>
              <Button size="xs" variant="outline" onClick={() => copyToClipboard(phoneLink)}>
                {isCopied ? gt`Copied` : <T>Copy link</T>}
              </Button>
            </p>
            {webLink === null ? null : (
              <p>
                <a
                  href={webLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-all underline underline-offset-2"
                >
                  {gt`Open this thread on the web`}
                </a>
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function TypeToTurnOn() {
  return (
    <p className="text-muted-foreground">
      <T>
        Type <code>/remote-control</code> to turn it on.
      </T>
    </p>
  );
}

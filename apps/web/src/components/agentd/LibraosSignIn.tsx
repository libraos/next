import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, Var } from "gt-react";
import { useEffect, useEffectEvent, useId, type ReactNode } from "react";

import {
  openLibraosSignInPage,
  useLibraosGateway,
  useLibraosSignIn,
} from "../../lib/libraosGatewayState";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

const focusOnMount = (node: HTMLElement | null) => node?.focus({ preventScroll: true });

/**
 * While a LibraOS sign-in runs, the page shows only its waiting view in place of `children`: the
 * code to check, Open LibraOS again and Cancel. Once approved `children` are back, and `onFinished`
 * is called for a page that also has to move on.
 */
export function LibraosSignInGate({
  environmentId,
  onFinished,
  children,
}: {
  readonly environmentId: EnvironmentId | null | undefined;
  readonly onFinished?: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  const signIn = useLibraosSignIn(environmentId);
  if (signIn.view === null) return children;
  return <LibraosSignInView signIn={signIn} onFinished={onFinished} />;
}

function LibraosSignInView({
  signIn,
  onFinished,
}: {
  readonly signIn: ReturnType<typeof useLibraosSignIn>;
  readonly onFinished?: (() => void) | undefined;
}) {
  const gt = useGT();
  const headingId = useId();
  const view = signIn.view;
  const desktop = typeof window !== "undefined" && window.desktopBridge !== undefined;

  const handBack = useEffectEvent(() => {
    toastManager.add({ type: "success", title: gt`Signed in to LibraOS` });
    signIn.finish();
    onFinished?.();
  });
  const follow = useEffectEvent(() => {
    if (view?.kind === "waiting" && !view.opened) signIn.follow(view.signIn);
  });
  const kind = view?.kind ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sign-in is approved in the browser; the view follows the server's wait and hands back once it answers
  useEffect(() => {
    if (kind === "done") handBack();
    else if (kind === "waiting") follow();
  }, [kind]);

  if (view === null) return null;
  const status =
    view.kind === "starting" ? (
      <T>Opening LibraOS in your browser…</T>
    ) : view.kind === "waiting" ? (
      view.opened ? (
        <T>LibraOS is open in your browser. Sign in there and click Approve.</T>
      ) : (
        <T>Continue in your browser: sign in to LibraOS and click Approve.</T>
      )
    ) : view.kind === "done" ? (
      <T>Signed in to LibraOS</T>
    ) : null;

  return (
    <section
      ref={focusOnMount}
      tabIndex={-1}
      aria-labelledby={headingId}
      className="mx-auto w-full max-w-xl space-y-5 outline-none"
    >
      <h1
        id={headingId}
        className="text-center text-3xl font-semibold tracking-tight text-foreground"
      >
        <T>Sign in to LibraOS</T>
      </h1>
      <div className="space-y-3 rounded-lg border border-border bg-card px-4 py-3 text-sm">
        <div role="status" aria-live="polite" className="space-y-3">
          {status === null ? null : <p className="text-foreground">{status}</p>}
          {view.kind === "waiting" ? (
            <p className="text-muted-foreground">
              <T>Waiting for approval…</T>
            </p>
          ) : null}
        </div>
        {view.kind === "waiting" ? (
          <p className="text-muted-foreground">
            <T>
              Check that the page shows{" "}
              <span className="font-mono font-semibold text-foreground">
                <Var>{view.signIn.userCode}</Var>
              </span>
              . No account yet? You can create one there.
            </T>
          </p>
        ) : null}
        {view.kind === "failed" ? (
          <p role="alert" className="text-destructive-foreground">
            {view.error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {view.kind === "waiting" ? (
            <Button
              size="sm"
              onClick={() => openLibraosSignInPage(view.signIn.verificationUriComplete)}
            >
              {view.opened || desktop ? <T>Open LibraOS again</T> : <T>Continue in browser</T>}
            </Button>
          ) : null}
          {view.kind === "failed" ? (
            <Button size="sm" disabled={!signIn.canChange} onClick={() => void signIn.start()}>
              {view.hadCode ? <T>Get a new code</T> : <T>Try again</T>}
            </Button>
          ) : null}
          {view.kind === "done" ? null : (
            <Button variant="outline" size="sm" onClick={() => void signIn.cancel()}>
              <T>Cancel</T>
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * Whether the LibraOS status says nobody is signed in on this environment; false while it is
 * unread or failed, so a cloud entry point never asks to sign in on a guess.
 */
export function useLibraosSignedOut(environmentId: EnvironmentId | null | undefined): boolean {
  const gateway = useLibraosGateway(environmentId);
  return gateway.data?.connected === false;
}

/**
 * The one message every cloud entry point shows while nobody is signed in to LibraOS: what the
 * feature does without this computer, and Sign in. `action` replaces Sign in where the entry point
 * signs in another way (this device's own account).
 */
export function LibraosAccountNeeded({
  environmentId,
  reason,
  action,
}: {
  readonly environmentId: EnvironmentId | null | undefined;
  readonly reason: ReactNode;
  readonly action?: ReactNode;
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      data-libraos-account-needed=""
      className="space-y-2 rounded-lg border border-border bg-muted/30 px-3 py-2.5 text-xs"
    >
      <p id={headingId} className="font-medium text-foreground text-sm">
        <T>This needs a LibraOS account</T>
      </p>
      <p className="text-muted-foreground">{reason}</p>
      <p className="text-muted-foreground">
        <T>Your own agents work without one and keep their own sign-in and billing.</T>
      </p>
      {action ?? <LibraosAccountSignIn environmentId={environmentId} />}
    </section>
  );
}

/** Sign in to LibraOS in place: the button, then the code to check and what went wrong. */
export function LibraosAccountSignIn({
  environmentId,
  onSignedIn,
}: {
  readonly environmentId: EnvironmentId | null | undefined;
  readonly onSignedIn?: () => void;
}) {
  const gt = useGT();
  const signIn = useLibraosSignIn(environmentId);
  const view = signIn.view;
  const desktop = typeof window !== "undefined" && window.desktopBridge !== undefined;
  const handBack = useEffectEvent(() => {
    toastManager.add({ type: "success", title: gt`Signed in to LibraOS` });
    signIn.finish();
    onSignedIn?.();
  });
  const kind = view?.kind ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sign-in is approved in the browser; the notice hands back once the server's wait answers
  useEffect(() => {
    if (kind === "done") handBack();
  }, [kind]);

  if (view === null || view.kind === "done") {
    return (
      <Button
        type="button"
        size="xs"
        disabled={!signIn.canChange}
        onClick={() => void signIn.start()}
      >
        <T>Sign in to LibraOS</T>
      </Button>
    );
  }
  return (
    <div className="space-y-2">
      <p role="status" aria-live="polite" className="text-foreground">
        {view.kind === "starting" ? (
          <T>Opening LibraOS in your browser…</T>
        ) : view.kind === "waiting" ? (
          <T>
            Sign in in your browser and click Approve. Check that the page shows{" "}
            <span className="font-mono font-semibold">
              <Var>{view.signIn.userCode}</Var>
            </span>
            .
          </T>
        ) : null}
      </p>
      {view.kind === "failed" ? (
        <p role="alert" className="wrap-anywhere text-destructive-foreground">
          {view.error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {view.kind === "waiting" ? (
          <Button
            type="button"
            size="xs"
            onClick={() => openLibraosSignInPage(view.signIn.verificationUriComplete)}
          >
            {view.opened || desktop ? <T>Open LibraOS again</T> : <T>Continue in browser</T>}
          </Button>
        ) : null}
        {view.kind === "failed" ? (
          <Button
            type="button"
            size="xs"
            disabled={!signIn.canChange}
            onClick={() => void signIn.start()}
          >
            {view.hadCode ? <T>Get a new code</T> : <T>Try again</T>}
          </Button>
        ) : null}
        <Button type="button" size="xs" variant="ghost" onClick={() => void signIn.cancel()}>
          <T>Cancel</T>
        </Button>
      </div>
    </div>
  );
}

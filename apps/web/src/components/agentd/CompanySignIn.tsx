import { T, useGT, Var } from "gt-react";
import { useEffect, useEffectEvent } from "react";

import {
  openLibraosSignInPage,
  useLibraosGateway,
  useLibraosSignIn,
} from "../../lib/libraosGatewayState";
import { Button } from "../ui/button";
import { libraosWorkspace } from "./libraosAccount.logic";
import { libraosConsoleUrl } from "./libraosConsole";

/** What the sign-in is for: a chat not sent yet, the message that waits for it, or a chat to move. */
type Waits = "chat" | "message" | "move";

/**
 * After a switch of teams Cloud needs a sign-in with the team in use (core#2188): this says so, and
 * how the sign-in goes. The description beside it can be cut off, so what matters is here.
 */
export function CompanySignInTitle({ waits }: { readonly waits: Waits }) {
  const gt = useGT();
  const account = useLibraosGateway().data?.account ?? null;
  const { view } = useLibraosSignIn();
  const team = libraosWorkspace(account) ?? account?.email ?? "LibraOS";
  if (view?.kind === "waiting") return gt`Approve the sign-in for ${{ team }} in your browser`;
  if (view?.kind === "failed")
    return view.otherAccount
      ? gt`You approved another team, not ${{ team }}`
      : gt`Couldn’t sign in for ${{ team }}`;
  return waits === "message"
    ? gt`Not sent yet: Cloud needs a sign-in for ${{ team }}`
    : gt`Cloud needs a sign-in for ${{ team }}`;
}

/** What to do, or how the sign-in goes. */
export function CompanySignInDescription({ waits }: { readonly waits: Waits }) {
  const gt = useGT();
  const { view } = useLibraosSignIn();
  switch (view?.kind) {
    case "starting":
      return <T>Opening LibraOS in your browser…</T>;
    case "waiting":
      return (
        <T>
          Code{" "}
          <span className="font-mono">
            <Var>{view.signIn.userCode}</Var>
          </span>
          . LibraOS Console must be on this team when you approve.
        </T>
      );
    case "failed":
      return (
        <span role="alert">
          {view.otherAccount ? gt`Switch teams in LibraOS Console, then try again.` : view.error}
        </span>
      );
    case "done":
      return <T>Signed in to LibraOS</T>;
    case undefined:
      return waits === "chat"
        ? gt`Sign in to LibraOS with this team, or choose another place in Run on.`
        : waits === "message"
          ? gt`Your message goes out once you are signed in.`
          : gt`The chat goes on once you are signed in.`;
  }
}

export function CompanySignInButtons({ size = "xs" }: { readonly size?: "xs" | "sm" }) {
  const signIn = useLibraosSignIn();
  const { view } = signIn;
  const follow = useEffectEvent(() => {
    if (view?.kind === "waiting" && !view.opened) signIn.follow(view.signIn, "stay");
  });
  const kind = view?.kind;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a sign-in the server still runs after a reload is approved in the browser, and only its wait says so
  useEffect(() => {
    if (kind === "waiting") follow();
  }, [kind]);

  const button = { size, variant: "outline" } as const;
  if (view?.kind === "waiting" || view?.kind === "starting")
    return (
      <>
        {view.kind === "waiting" ? (
          <Button
            {...button}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => openLibraosSignInPage(view.signIn.verificationUriComplete)}
          >
            <T>Open LibraOS again</T>
          </Button>
        ) : null}
        <Button
          size={size}
          variant="ghost"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => void signIn.cancel()}
        >
          <T>Cancel</T>
        </Button>
      </>
    );
  return (
    <>
      {view?.kind === "failed" && view.otherAccount ? (
        <Button
          {...button}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => openLibraosSignInPage(libraosConsoleUrl("/teams"))}
        >
          <T>Open LibraOS Console</T>
        </Button>
      ) : null}
      <Button
        {...button}
        disabled={!signIn.canChange || view?.kind === "done"}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => void signIn.start("stay")}
      >
        {view?.kind === "failed" ? <T>Try again</T> : <T>Sign in</T>}
      </Button>
    </>
  );
}

import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CodeIcon, MessagesSquareIcon, PlugIcon } from "lucide-react";
import type { ReactElement, ReactNode } from "react";

import { useLibraosGatewayConnected } from "../../lib/libraosGatewayState";
import { Button } from "../ui/button";
import { WelcomeLibraosRow } from "./WelcomeLibraosRow";

/** The Welcome page's first question; the answer picks the setup that follows. */
export function WelcomeSetupQuestion({
  onChoose,
}: {
  readonly onChoose: (path: "code" | "chat") => void;
}) {
  return (
    <section className="space-y-2.5">
      <h2 className="mb-4 text-center text-base font-medium text-foreground">
        <T>Do you write code in this app?</T>
      </h2>
      <Choice
        icon={<MessagesSquareIcon className="size-5" />}
        title={<T>No, I want to chat and use my apps</T>}
        detail={
          <T>Sign in, connect the apps you use, and chat. Nothing to install on this computer.</T>
        }
        onClick={() => onChoose("chat")}
      />
      <Choice
        icon={<CodeIcon className="size-5" />}
        title={<T>Yes, I write code</T>}
        detail={<T>Set up coding agents and bring in your projects.</T>}
        onClick={() => onChoose("code")}
      />
    </section>
  );
}

function Choice({
  icon,
  title,
  detail,
  onClick,
}: {
  readonly icon: ReactNode;
  readonly title: ReactNode;
  readonly detail: ReactNode;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="flex w-full items-center gap-3 rounded-lg border bg-card px-4 py-3 text-start hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
      onClick={onClick}
    >
      <span className="shrink-0 text-muted-foreground">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-foreground">{title}</span>
        <span className="block text-xs leading-relaxed text-muted-foreground">{detail}</span>
      </span>
    </button>
  );
}

/**
 * Setup for someone who does not write code: a LibraOS sign-in gives the models through the
 * Gateway, so no coding agent, Git or terminal is asked for. Continue opens Connectors.
 */
export function WelcomeChatSetup({
  environmentId,
  gatewayLink,
  busy,
  onContinue,
  onSkip,
  onChangePath,
}: {
  readonly environmentId: EnvironmentId;
  readonly gatewayLink: ReactElement;
  readonly busy: boolean;
  readonly onContinue: () => void;
  readonly onSkip: () => void;
  readonly onChangePath: () => void;
}) {
  const gt = useGT();
  const connected = useLibraosGatewayConnected(environmentId);
  return (
    <section aria-label={gt`Setup`}>
      <ol className="space-y-2.5">
        <WelcomeLibraosRow environmentId={environmentId} gatewayLink={gatewayLink} />
        <li className="flex min-h-16 items-center gap-3 rounded-lg border bg-card px-4 py-3">
          <PlugIcon className="size-6 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-foreground">
              <T>Connect your apps</T>
            </span>
            <p className="text-xs leading-relaxed text-muted-foreground">
              <T>
                Next, add an app such as your case or document system from Connectors, then sign in
                to it in your browser. Chats can then use it.
              </T>
            </p>
          </div>
        </li>
      </ol>
      <div className="mt-7 flex justify-center">
        <Button disabled={!connected || busy} onClick={onContinue}>
          {busy ? gt`Starting…` : gt`Continue to Connectors`}
        </Button>
      </div>
      <div className="mt-2 flex flex-wrap justify-center gap-x-2">
        {connected ? null : (
          <Button variant="ghost" size="sm" disabled={busy} onClick={onSkip}>
            <T>Skip for now</T>
          </Button>
        )}
        <Button variant="ghost" size="sm" disabled={busy} onClick={onChangePath}>
          <T>I write code: set up coding agents</T>
        </Button>
      </div>
    </section>
  );
}

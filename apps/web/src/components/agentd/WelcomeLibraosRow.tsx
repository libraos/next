import { useAtomValue } from "@effect/atom-react";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useLocale } from "gt-react";
import type { ReactElement, ReactNode } from "react";

import {
  useBuyLibraosCredits,
  useLibraosCredits,
  useLibraosGateway,
  useLibraosSignIn,
} from "../../lib/libraosGatewayState";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { T3Wordmark } from "../T3Wordmark";
import { Button } from "../ui/button";
import { useAmountsHidden } from "./amounts";
import { BuyLibraosCreditsButton } from "./LibraosCredits";
import { formatCreditsUsd } from "./libraosCredits.logic";
import { libraosBalance, libraosConnection, libraosReadyAgents } from "./libraosAccount.logic";
import { useLibraosMemberLines } from "./useLibraosMemberLines";
import { useMissingUsageScopeLine } from "./useMissingUsageScopeLine";

/**
 * The welcome page's LibraOS row, shaped like an agent row: the account (cloud workers, every
 * device, models with nothing to install), not a preferred agent. Sign in starts the browser
 * sign-in at once; Manage leads to the Gateway screen. `chatOnly` is the non-developer setup: it
 * names only the bundled Pi, never a coding agent.
 */
export function WelcomeLibraosRow({
  environmentId,
  gatewayLink,
  chatOnly = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly gatewayLink: ReactElement;
  readonly chatOnly?: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const gateway = useLibraosGateway(environmentId);
  const credits = useLibraosCredits(environmentId);
  const amountsHidden = useAmountsHidden();
  const signIn = useLibraosSignIn(environmentId);
  const buying = useBuyLibraosCredits(credits.environmentId);
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const settings = useAtomValue(serverEnvironment.configValueAtom(environmentId))?.settings;
  const ready = libraosReadyAgents(
    providers,
    settings,
    resolveProviderInstanceDisplayName,
    chatOnly,
  );
  const connection = libraosConnection(gateway);
  const balance = libraosBalance(credits, credits.data?.plan != null);
  const member = useLibraosMemberLines(credits.data);
  const missingScope = useMissingUsageScopeLine();
  const link = (action: string) => (
    <Button
      className="shrink-0"
      size="xs"
      variant="outline"
      aria-label={gt`${{ action }}: ${{ agent: "LibraOS" }}`}
      render={gatewayLink}
    >
      {action}
    </Button>
  );

  let lines: ReactNode;
  let action: ReactNode;
  switch (connection.kind) {
    case "checking":
      lines = <Line>{gt`Checking connection…`}</Line>;
      action = null;
      break;
    case "failed":
      lines = <Line tone="error">{connection.error}</Line>;
      action = (
        <Button className="shrink-0" size="xs" variant="outline" onClick={gateway.refresh}>
          {gt`Retry`}
        </Button>
      );
      break;
    case "signedOut":
      lines = (
        <Line>
          {gt`One account for cloud workers that keep going while this computer is off, all your computers and your phone, and models with no agent to install.`}
        </Line>
      );
      action = (
        <Button
          className="shrink-0"
          size="xs"
          variant="outline"
          disabled={!signIn.canChange}
          aria-label={gt`${{ action: gt`Sign in` }}: ${{ agent: "LibraOS" }}`}
          onClick={() => void signIn.start()}
        >
          {gt`Sign in`}
        </Button>
      );
      break;
    case "rejected":
      // Only the Gateway route refused the key: the account's workers and devices do not use it.
      lines = (
        <Line tone="warning">
          {gt`LibraOS Gateway models are unavailable: the Gateway rejected this key.`}
        </Line>
      );
      action = link(gt({ context: "verb, connects the LibraOS Gateway again" })`Reconnect`);
      break;
    case "connected": {
      const manage = link(gt({ context: "verb, opens the LibraOS account panel" })`Manage`);
      const agents =
        ready.gateway.length === 0
          ? null
          : gt`${{ agents: new Intl.ListFormat(locale, { type: "conjunction" }).format(ready.gateway) }} ready, nothing to install`;
      const memberLine = member === null ? null : (member.limit ?? member.plan);
      const money =
        member !== null ? (
          memberLine === null ? null : (
            <Line tone={member.reached ? "warning" : "muted"}>{memberLine}</Line>
          )
        ) : balance.kind === "usedUp" ? (
          <Line tone="warning">{gt`Credits used up. Buy credits to use LibraOS Gateway.`}</Line>
        ) : (balance.kind === "low" || balance.kind === "ok") && !amountsHidden ? (
          <Line tone={balance.kind === "low" ? "warning" : "muted"}>
            {gt`${{ available: formatCreditsUsd(balance.credits.availableUsd, locale) }} available`}
          </Line>
        ) : balance.kind === "reading" ? (
          <Line>{gt`Reading balance…`}</Line>
        ) : balance.kind === "failed" ? (
          <Line tone={credits.missingScope ? "warning" : "muted"}>
            {credits.missingScope ? missingScope : gt`Balance unavailable`}
          </Line>
        ) : null;
      lines = (
        <>
          <Line tone="success">
            {agents ?? gt({ context: "LibraOS account status" })`Connected`}
          </Line>
          {money}
        </>
      );
      action =
        balance.kind === "usedUp" && buying.canBuy ? (
          <span className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            <BuyLibraosCreditsButton environmentId={environmentId} size="xs" />
            {manage}
          </span>
        ) : (
          manage
        );
      break;
    }
  }

  return (
    <li className="flex min-h-16 items-center gap-3 rounded-lg border bg-card px-4 py-3">
      <T3Wordmark className="size-6 shrink-0" />
      <div className="min-w-0 flex-1">
        <span className="block truncate font-semibold text-sm text-foreground">LibraOS</span>
        <div role="status" className="space-y-0.5">
          {lines}
        </div>
        {ready.othersReady && !chatOnly ? (
          <Line>{gt`Agents you already use keep their own sign-in and billing.`}</Line>
        ) : null}
      </div>
      {action}
    </li>
  );
}

function Line({
  tone = "muted",
  children,
}: {
  readonly tone?: "muted" | "success" | "warning" | "error";
  readonly children: ReactNode;
}) {
  return (
    <p
      className={cn(
        "text-xs leading-relaxed break-words",
        tone === "success"
          ? "text-success-foreground"
          : tone === "warning"
            ? "text-warning-foreground"
            : tone === "error"
              ? "text-destructive-foreground"
              : "text-muted-foreground",
      )}
    >
      {children}
    </p>
  );
}

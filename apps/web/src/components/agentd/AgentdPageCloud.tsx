import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { T, useLocale, Var } from "gt-react";
import { useState } from "react";

import { useAgentdCloudAccount } from "../../lib/agentdState";
import { Button } from "../ui/button";
import { useAmountsHidden } from "./amounts";
import { AgentdLoading, AgentdReadError } from "./AgentdPageReads";
import { CloudWorkersSetup } from "./CloudWorkersSetup";
import { CloudWorkersGitHubSetup } from "./CloudWorkersGitHubSetup";

/** Settings → Workers' Cloud Workers account: its credit, and setting up or replacing its key. */
export function AgentdPageCloud({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const locale = useLocale();
  const amountsHidden = useAmountsHidden();
  const account = useAgentdCloudAccount(environmentId);
  const [replacing, setReplacing] = useState(false);
  if (account.error !== null) return <AgentdReadError error={account.error} />;
  const setup = account.data;
  if (setup === null) return <AgentdLoading />;
  if (setup.unreachable === true)
    return (
      <div className="flex items-center gap-2 text-sm">
        <p role="status" className="text-muted-foreground">
          <T>Couldn’t reach LibraOS Engine.</T>
        </p>
        <Button type="button" size="xs" variant="outline" onClick={account.refresh}>
          <T>Retry</T>
        </Button>
      </div>
    );
  if (!setup.supported)
    return (
      <p className="text-sm text-muted-foreground">
        <T>This version of LibraOS Engine has no Cloud Workers.</T>
      </p>
    );
  const configured = setup.problem !== "setup";
  const balance = formatBalance(setup.balanceUsd, locale);
  const form = (cancel?: () => void) => (
    <CloudWorkersSetup
      environmentId={environmentId}
      canConfigure={setup.canConfigure}
      setupNeedsUpgrade={setup.setupNeedsUpgrade}
      setupUrl={setup.setupUrl}
      keyRejected={setup.keyRejected}
      onConfigured={() => {
        setReplacing(false);
        account.refresh();
      }}
      onCancel={cancel}
    />
  );
  if (!configured)
    return (
      <div className="space-y-2 text-sm">
        {setup.keyRejected === true ? null : (
          <p>
            <T>Cloud Workers aren’t set up on this machine.</T>
          </p>
        )}
        {form()}
      </div>
    );
  return (
    <div className="space-y-2 text-sm">
      {amountsHidden ? (
        <p>
          <T>Cloud Workers are set up.</T>
        </p>
      ) : balance !== null ? (
        <p>
          <T>
            Available LibraOS credit: <Var>{balance}</Var>
          </T>
        </p>
      ) : setup.balanceText ? (
        <p className="whitespace-pre-wrap break-words">{setup.balanceText}</p>
      ) : (
        <p className="text-muted-foreground">
          <T>LibraOS balance unavailable.</T>
        </p>
      )}
      {replacing ? null : <CloudWorkersGitHubSetup environmentId={environmentId} setup={setup} />}
      {replacing ? (
        form(() => setReplacing(false))
      ) : setup.canConfigure ? (
        <Button type="button" size="xs" variant="outline" onClick={() => setReplacing(true)}>
          <T>Replace the account key</T>
        </Button>
      ) : null}
    </div>
  );
}

function formatBalance(balanceUsd: number | null, locale: string): string | null {
  return balanceUsd === null
    ? null
    : new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(balanceUsd);
}

/** The Engine page's line on Cloud Workers; setting them up lives in Settings → Workers. */
export function AgentdCloudSummary({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const locale = useLocale();
  const setup = useAgentdCloudAccount(environmentId).data;
  const amountsHidden = useAmountsHidden();
  const balance = setup && !amountsHidden ? formatBalance(setup.balanceUsd, locale) : null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <p className="text-muted-foreground">
        {setup == null || setup.unreachable === true ? (
          <T>Set up and manage Cloud Workers in Settings.</T>
        ) : !setup.supported ? (
          <T>This version of LibraOS Engine has no Cloud Workers.</T>
        ) : setup.problem === "setup" ? (
          <T>Cloud Workers aren’t set up on this machine.</T>
        ) : balance !== null ? (
          <T>
            Cloud Workers are set up. Available LibraOS credit: <Var>{balance}</Var>
          </T>
        ) : (
          <T>Cloud Workers are set up.</T>
        )}
      </p>
      {setup?.supported === false ? null : (
        <Button
          size="xs"
          variant="outline"
          render={<Link to="/settings/workers" hash="workers-cloud" />}
        >
          <T>Cloud Workers settings</T>
        </Button>
      )}
    </div>
  );
}

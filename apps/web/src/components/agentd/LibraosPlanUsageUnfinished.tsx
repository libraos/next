import { T } from "gt-react";

import { useAgentdCloudBalance } from "../../lib/agentdState";
import { useLibraosGateway } from "../../lib/libraosGatewayState";
import { FinishSignIn, useLibraosEngineLink } from "./AgentdWorkspaceSource";

/**
 * The Usage page's stand-in for the LibraOS plan bars. They are read through LibraOS Engine, which
 * has none to give until it holds the account; signed in without that, the page would only leave
 * the plan out, so it offers the one approval that finishes the sign-in.
 */
export function LibraosPlanUsageUnfinished() {
  const environmentId = useLibraosGateway().environmentId;
  const link = useLibraosEngineLink(environmentId);
  const balance = useAgentdCloudBalance(environmentId);
  if (environmentId === null || link.signedOut || link.linked !== false || !link.canLink)
    return null;
  return (
    <FinishSignIn
      environmentId={environmentId}
      consequence={
        <T>
          You’re signed in to LibraOS, but LibraOS Engine here isn’t connected to your account yet,
          so your plan’s usage can’t be shown.
        </T>
      }
      onFinished={() => {
        link.refresh();
        balance.refresh();
      }}
    />
  );
}

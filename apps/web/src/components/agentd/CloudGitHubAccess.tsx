import { useAtomValue } from "@effect/atom-react";
import type {
  AgentdCloudGitHubCheck,
  AgentdCloudGitHubConnect,
  AgentdCloudGitHubRefusal,
} from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, Var } from "gt-react";
import { useEffect, useState } from "react";

import { isElectron } from "../../env";
import { agentdEnvironment, useAgentdCloudGitHub } from "../../lib/agentdState";
import { subscribeDocumentReturn } from "../../lib/documentActivity";
import { openLibraosSignInPage } from "../../lib/libraosGatewayState";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { ExternalLinkButton, GitHubAppNeeded } from "./GitHubAppInstall";
import type { CloudGitHubProblem } from "./startTask.logic";

export function useCloudGitHubAccess(cwd: string | null, environmentId: EnvironmentId | null) {
  const query = useAgentdCloudGitHub(cwd, environmentId);
  const { refresh } = query;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- recheck GitHub after approval or App installation in another tab or browser
  useEffect(() => {
    if (environmentId !== null) return subscribeDocumentReturn(refresh);
  }, [environmentId, refresh]);
  return query;
}

function useCloudGitHubProblemText(
  problem: CloudGitHubProblem | null,
  login: string | null = null,
) {
  const gt = useGT();
  switch (problem) {
    case "checking":
      return gt`Checking GitHub access…`;
    case "unavailable":
      return gt`Couldn’t check GitHub access for Cloud Workers.`;
    case "not_connected":
      return gt`Connect GitHub to run tasks on Cloud Workers.`;
    case "token_revoked":
      return gt`Your GitHub connection has expired or been revoked. Reconnect GitHub.`;
    case "no_push":
      return login === null
        ? gt`Your GitHub account needs write access to this repository.`
        : gt`${{ login }} needs write access to this repository on GitHub.`;
    case "not_found":
      return gt`Cloud Workers couldn’t find this repository with your connected GitHub account.`;
    case "app_not_installed":
      return gt`The repository owner must install the Cloud Workers GitHub App on this repository.`;
    case null:
      return null;
  }
}

export function ConnectCloudGitHub({
  environmentId,
  reconnect = false,
  onConnected,
}: {
  readonly environmentId: EnvironmentId;
  readonly reconnect?: boolean;
  readonly onConnected?: (() => void) | undefined;
}) {
  const allowed = useAtomValue(agentdEnvironment.cloudGitHubConnect.permissionAtom(environmentId));
  const connect = useAtomCommand(agentdEnvironment.cloudGitHubConnect, { reportFailure: false });
  const wait = useAtomCommand(agentdEnvironment.cloudGitHubWait, { reportFailure: false });
  const [flow, setFlow] = useState<AgentdCloudGitHubConnect | "starting" | null>(null);
  const busy = flow === "starting" || flow?.state === "pending";

  async function start() {
    if (!allowed || busy) return;
    setFlow("starting");
    // Reserve the web tab on the click, before the browser would block window.open.
    const popup = isElectron ? null : window.open("about:blank", "_blank");
    if (popup !== null) popup.opener = null;
    const opened = await connect({ environmentId, input: {} });
    if (opened._tag === "Failure") {
      popup?.close();
      setFlow({ state: "failed" });
      return;
    }
    const initial = opened.value;
    if (initial.state !== "pending") {
      popup?.close();
      setFlow(initial);
      if (initial.state === "connected") onConnected?.();
      return;
    }
    setFlow(initial);
    if (isElectron) openLibraosSignInPage(initial.url);
    else if (popup !== null && !popup.closed) popup.location.replace(initial.url);
    const final = await wait({ environmentId, input: { attempt: initial.attempt } });
    if (final._tag === "Failure") {
      setFlow({ state: "failed" });
      return;
    }
    setFlow(final.value);
    if (final.value.state === "connected") onConnected?.();
  }

  if (flow !== "starting" && flow?.state === "connected")
    return (
      <p role="status">
        <T>
          Connected as <Var>{flow.login}</Var>
        </T>
      </p>
    );
  if (flow !== "starting" && flow?.state === "pending")
    return (
      <div className="space-y-1.5">
        <p role="status">
          <T>
            Approve the GitHub connection in your browser. Check that the page shows{" "}
            <code className="font-semibold">
              <Var>{flow.code}</Var>
            </code>
            .
          </T>
        </p>
        <ExternalLinkButton href={flow.url}>
          <T>Open GitHub connection page</T>
        </ExternalLinkButton>
      </div>
    );
  if (!allowed)
    return (
      <p className="text-muted-foreground">
        <T>This connection can’t connect GitHub.</T>
      </p>
    );
  return (
    <div className="space-y-1.5">
      {flow === "starting" || flow === null ? null : (
        <p role="alert" className="text-destructive">
          {flow.state === "expired" ? (
            <T>The GitHub connection code expired. Try again.</T>
          ) : flow.state === "denied" ? (
            <T>GitHub connection was declined. You can try again.</T>
          ) : (
            <T>Couldn’t connect GitHub. Try again.</T>
          )}
        </p>
      )}
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={busy}
        onClick={() => void start()}
      >
        {busy ? (
          <T>Starting GitHub connection…</T>
        ) : reconnect ? (
          <T>Reconnect GitHub</T>
        ) : (
          <T>Connect GitHub</T>
        )}
      </Button>
    </div>
  );
}

function gitHubRepositoryUrl(repository: string | null): string | null {
  return repository !== null &&
    /^[a-z\d][a-z\d-]{0,38}\/(?!-|\.{1,2}$)[\w.-]{1,100}$/i.test(repository)
    ? `https://github.com/${repository}`
    : null;
}

export function CloudGitHubRefusal({
  environmentId,
  reason,
  repository = null,
  login = null,
  installUrl = null,
  onConnected,
  id,
}: {
  readonly environmentId: EnvironmentId;
  readonly reason: AgentdCloudGitHubRefusal;
  readonly repository?: string | null;
  readonly login?: string | null;
  readonly installUrl?: string | null;
  readonly onConnected?: (() => void) | undefined;
  readonly id?: string | undefined;
}) {
  const text = useCloudGitHubProblemText(reason, login);
  const href = gitHubRepositoryUrl(repository);
  if (reason === "app_not_installed")
    return (
      <div id={id}>
        <GitHubAppNeeded repository={repository} alert installUrl={installUrl} />
      </div>
    );
  return (
    <div id={id} className="space-y-1.5 text-xs">
      <p>{text}</p>
      {reason === "not_connected" || reason === "token_revoked" ? (
        <ConnectCloudGitHub
          environmentId={environmentId}
          reconnect={reason === "token_revoked"}
          onConnected={onConnected}
        />
      ) : href ? (
        <ExternalLinkButton href={href}>
          <T>Open repository on GitHub</T>
        </ExternalLinkButton>
      ) : null}
    </div>
  );
}

export function CloudGitHubAccess({
  access,
  problem,
  environmentId,
  refresh,
  id,
}: {
  readonly access: AgentdCloudGitHubCheck | null;
  readonly problem: CloudGitHubProblem | null;
  readonly environmentId: EnvironmentId;
  readonly refresh: () => void;
  readonly id?: string | undefined;
}) {
  const text = useCloudGitHubProblemText(problem);
  const canConnect = access?.state === "not_connected" || access?.state === "token_revoked";
  const status =
    problem === "checking" || problem === "unavailable" ? (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <p role="status">{text}</p>
        {problem === "unavailable" ? (
          <Button type="button" size="xs" variant="outline" onClick={refresh}>
            <T>Retry</T>
          </Button>
        ) : null}
      </div>
    ) : null;
  if (status !== null && !canConnect) return <div id={id}>{status}</div>;
  if (access?.state === "ready")
    return (
      <p id={id} role="status" className="text-xs">
        <T>
          GitHub: <Var>{access.login}</Var> can push to <Var>{access.repository}</Var>
        </T>
      </p>
    );
  if (access === null || access.state === "connected" || access.state === "unsupported")
    return null;
  return (
    <div id={id} className="space-y-1.5">
      {status}
      <CloudGitHubRefusal
        environmentId={environmentId}
        reason={access.state}
        repository={access.repository}
        login={access.login}
        installUrl={access.installUrl}
        onConnected={refresh}
      />
    </div>
  );
}

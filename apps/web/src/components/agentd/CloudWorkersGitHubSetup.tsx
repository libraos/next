import type { AgentdCloudSetup, EnvironmentId } from "@t3tools/contracts";
import { T, Var } from "gt-react";

import { getAppModalReturnThreadTarget } from "../sidebar/mainAppLocation";
import { Button } from "../ui/button";
import {
  CloudGitHubAccess,
  CloudGitHubRefusal,
  ConnectCloudGitHub,
  useCloudGitHubAccess,
} from "./CloudGitHubAccess";
import { InstallGitHubAppButton, isLibraosJobApi } from "./GitHubAppInstall";
import { useTaskDirectory } from "./taskPlan";

export function CloudWorkersGitHubSetup({
  environmentId,
  setup,
  onRetry,
}: {
  readonly environmentId: EnvironmentId;
  readonly setup: AgentdCloudSetup;
  /** Reads Cloud Workers setup again, when Engine didn't say which Job API it uses. */
  readonly onRetry?: (() => void) | undefined;
}) {
  const previous = getAppModalReturnThreadTarget();
  const { cwd } = useTaskDirectory(
    previous?.kind === "server" && previous.threadRef.environmentId === environmentId
      ? previous.threadRef
      : null,
  );
  const hosted = isLibraosJobApi(setup.setupUrl);
  const github = useCloudGitHubAccess(
    cwd,
    hosted && setup.githubAvailable === true ? environmentId : null,
  );
  // Never an empty step: what is missing is said instead.
  if (!hosted)
    return setup.setupUrl ? (
      <p className="text-muted-foreground text-xs">
        <T>
          These Cloud Workers use <Var>{setup.setupUrl}</Var>. Whoever runs it gives it access to
          your GitHub repositories.
        </T>
      </p>
    ) : (
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <p role="status" className="text-muted-foreground">
          <T>
            LibraOS Engine didn’t say which Cloud Workers service it uses, so the GitHub connection
            can’t be checked.
          </T>
        </p>
        {onRetry ? (
          <Button type="button" size="xs" variant="outline" onClick={onRetry}>
            <T>Retry</T>
          </Button>
        ) : null}
      </div>
    );
  const access = github.data;
  const legacy = setup.githubAvailable !== true || access?.state === "unsupported";
  if (legacy) return <InstallGitHubAppButton />;
  const connect = access?.state === "not_connected" || access?.state === "token_revoked";
  if (access === null || (github.error !== null && !connect))
    return (
      <CloudGitHubAccess
        access={access}
        problem={github.error !== null ? "unavailable" : "checking"}
        environmentId={environmentId}
        refresh={github.refresh}
      />
    );
  return (
    <div className="space-y-2">
      {github.error !== null ? (
        <CloudGitHubAccess
          access={null}
          problem="unavailable"
          environmentId={environmentId}
          refresh={github.refresh}
        />
      ) : null}
      <ol className="list-decimal space-y-2 ps-4 text-xs">
        <li className="space-y-1.5">
          {connect ? (
            <ConnectCloudGitHub
              environmentId={environmentId}
              reconnect={access.state === "token_revoked"}
              onConnected={github.refresh}
            />
          ) : access.login !== null ? (
            <p role="status">
              <T>
                Connected as <Var>{access.login}</Var>
              </T>
            </p>
          ) : (
            <p>
              <T>GitHub connected</T>
            </p>
          )}
        </li>
        <li className="space-y-1.5">
          {access.state === "ready" ? (
            <p role="status">
              <T>
                GitHub App installed on <Var>{access.repository}</Var>.
              </T>
            </p>
          ) : connect ? (
            <p className="text-muted-foreground">
              <T>Install the GitHub App after connecting GitHub.</T>
            </p>
          ) : access.state === "connected" ? (
            <>
              <p>
                <T>Install the GitHub App on each repository you want to use for cloud tasks.</T>
              </p>
              <InstallGitHubAppButton />
            </>
          ) : (
            <CloudGitHubRefusal
              environmentId={environmentId}
              reason={access.state}
              repository={access.repository}
              login={access.login}
              installUrl={access.installUrl}
            />
          )}
        </li>
      </ol>
    </div>
  );
}

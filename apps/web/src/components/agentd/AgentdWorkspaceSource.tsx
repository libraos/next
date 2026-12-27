import type { AgentdWorkspaceDefaults } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { useState, type ReactNode } from "react";

import { useAgentdCloudAccount, useAgentdWorkspaceDefaults } from "../../lib/agentdState";
import { useLibraosCredits, useLibraosGateway } from "../../lib/libraosGatewayState";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { WorkspacesOffText } from "./AgentdWorkspaceAccess";
import { AgentdWorkspaceGateway } from "./AgentdWorkspaceGateway";
import { UseCompanyGatewayButton } from "./CompanyOwnChoice";
import { CloudWorkersSignIn } from "./CloudWorkersSetup";
import { isLibraosJobApi } from "./GitHubAppInstall";
import { LibraosAccountNeeded } from "./LibraosSignIn";
import { gatewayHost, workspaceSource, type WorkspaceSource } from "./workspaceSource.logic";

type Defaults = Extract<AgentdWorkspaceDefaults, { state: "read" }>;

/** Where a new workspace would open, with the read that changes once Engine is given the account. */
export function useWorkspaceSource(environmentId: EnvironmentId, defaults: Defaults | null) {
  const gateway = useLibraosGateway(environmentId).data;
  const account = useAgentdCloudAccount(environmentId);
  const setup = account.data;
  const source =
    defaults === null
      ? null
      : workspaceSource(defaults, {
          signedOut: gateway?.connected === false,
          linked: setup == null || !setup.supported ? null : setup.problem !== "setup",
          canLink:
            gateway?.account != null &&
            setup?.canConfigure === true &&
            setup.keyRejected !== true &&
            typeof setup.setupUrl === "string" &&
            isLibraosJobApi(setup.setupUrl),
        });
  return { source, refreshAccount: account.refresh };
}

const SETTINGS = { to: "/settings/workspaces" } as const;

/** Signed in, but Engine here was never given the account: one approval, with no key to handle. */
function FinishSignIn({
  environmentId,
  onFinished,
}: {
  readonly environmentId: EnvironmentId;
  readonly onFinished: () => void;
}) {
  return (
    <section className="space-y-2 rounded-lg border border-border bg-muted/30 px-3 py-2.5 text-xs">
      <p className="font-medium text-foreground text-sm">
        <T>Sign-in didn’t finish on this computer</T>
      </p>
      <p className="text-muted-foreground">
        <T>
          You’re signed in to LibraOS, but LibraOS Engine here isn’t connected to your account yet,
          so it can’t open a workspace.
        </T>
      </p>
      <CloudWorkersSignIn
        environmentId={environmentId}
        replacing={false}
        finishing
        onConfigured={onFinished}
      />
    </section>
  );
}

/**
 * The Engine page's one line on where a new workspace opens, or the one step still missing. A
 * gateway of the person's own is set in Settings, so no key field ever sits beside the list.
 */
export function WorkspaceSourceLine({
  environmentId,
  source,
  onChanged,
}: {
  readonly environmentId: EnvironmentId;
  readonly source: WorkspaceSource;
  readonly onChanged: () => void;
}) {
  if (source.kind === "finishSignIn")
    return (
      <div className="space-y-2">
        <FinishSignIn environmentId={environmentId} onFinished={onChanged} />
        <p className="text-muted-foreground text-xs">
          <Link {...SETTINGS} className="underline">
            <T>Use your own gateway instead</T>
          </Link>
        </p>
      </div>
    );
  return (
    <p className="text-muted-foreground text-xs">
      {source.kind === "cloud" ? (
        <T>New workspaces open on LibraOS Cloud.</T>
      ) : source.kind === "gateway" ? (
        source.origin === null ? (
          <T>New workspaces open on your own gateway.</T>
        ) : (
          <T>
            New workspaces open on your gateway at <Var>{gatewayHost(source.origin)}</Var>.
          </T>
        )
      ) : source.kind === "signIn" ? (
        <T>Workspaces can also open on a gateway of your own.</T>
      ) : (
        <T>Nothing on this computer can open a workspace yet.</T>
      )}{" "}
      <Link {...SETTINGS} className="underline">
        {source.kind === "cloud" || source.kind === "gateway" ? (
          <T context="verb: change where workspaces open">Change</T>
        ) : (
          <T>Set it in Settings</T>
        )}
      </Link>
    </p>
  );
}

/** Settings → Workspaces: where workspaces open, the account or a gateway of the person's own. */
export function WorkspaceSourceSettings({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const defaultsQuery = useAgentdWorkspaceDefaults(environmentId);
  const defaults = defaultsQuery.data?.state === "read" ? defaultsQuery.data : null;
  const { source, refreshAccount } = useWorkspaceSource(environmentId, defaults);
  const [ownGateway, setOwnGateway] = useState(false);
  const credits = useLibraosCredits(environmentId);
  const fromAccount = credits.data?.gateway?.setUp === "here";
  if (defaults === null || source === null) return null;
  const refresh = () => {
    setOwnGateway(false);
    refreshAccount();
    defaultsQuery.refresh();
    // A gateway set or removed here is no longer the account's.
    credits.refresh();
  };
  const off = defaults.reason === "workspaces_unavailable";
  // With nothing else to open with, the gateway form is the way forward and needs no button.
  const formShown = source.kind === "gateway" || source.kind === "none" || ownGateway;
  let description: ReactNode;
  switch (source.kind) {
    case "cloud":
      description = <T>LibraOS Cloud, billed to your LibraOS account.</T>;
      break;
    case "gateway":
      description =
        source.origin === null ? (
          <T>Your own gateway, billed by whoever runs it.</T>
        ) : fromAccount ? (
          <T>
            Your company gateway at <Var>{gatewayHost(source.origin)}</Var>, set by your LibraOS
            account.
          </T>
        ) : (
          <T>
            Your gateway at <Var>{gatewayHost(source.origin)}</Var>, billed by whoever runs it.
          </T>
        );
      break;
    case "signIn":
      description = <T>Sign in to LibraOS, or use a gateway of your own.</T>;
      break;
    case "finishSignIn":
      description = <T>LibraOS Cloud, once sign-in finishes on this computer.</T>;
      break;
    case "none":
      description = <T>Nothing on this computer can open a workspace yet.</T>;
      break;
  }
  return (
    <SettingsSection id="workspaces-source" title={gt`Workspaces`}>
      <SettingsRow
        id="workspaces-source-where"
        title={gt`Where workspaces run`}
        description={description}
        control={
          formShown ? undefined : (
            <Button size="xs" variant="outline" onClick={() => setOwnGateway(true)}>
              <T>Use your own gateway</T>
            </Button>
          )
        }
      >
        <div className="space-y-3 pt-2 pb-2 text-sm">
          {off ? (
            <p className="text-muted-foreground">
              <WorkspacesOffText />
            </p>
          ) : null}
          {credits.data?.gateway?.ownChoice === true ? (
            <div className="space-y-2 text-xs">
              <p className="text-muted-foreground">
                <T>
                  You set or removed the gateway on this computer yourself, so your company gateway
                  isn’t used.
                </T>
              </p>
              <UseCompanyGatewayButton environmentId={environmentId} />
            </div>
          ) : null}
          {source.kind === "signIn" ? (
            <LibraosAccountNeeded
              environmentId={environmentId}
              reason={
                <T>
                  A workspace is a machine in the cloud that keeps running while this computer is
                  off. LibraOS runs it for your account.
                </T>
              }
            />
          ) : null}
          {source.kind === "finishSignIn" ? (
            <FinishSignIn environmentId={environmentId} onFinished={refresh} />
          ) : null}
          {formShown ? (
            <AgentdWorkspaceGateway
              environmentId={environmentId}
              defaults={defaults}
              onChanged={refresh}
              onCancel={
                source.kind === "gateway" || source.kind === "none"
                  ? undefined
                  : () => setOwnGateway(false)
              }
            />
          ) : null}
        </div>
      </SettingsRow>
    </SettingsSection>
  );
}

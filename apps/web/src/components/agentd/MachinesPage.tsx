import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { RefreshCwIcon } from "lucide-react";
import type { ReactNode } from "react";

import { environmentCatalog } from "~/connection/catalog";
import { useAgentdWorkspaces } from "../../lib/agentdState";
import { cn } from "../../lib/utils";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { AppRouteModal, AppRouteModalClose } from "../AppRouteModal";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Button } from "../ui/button";
import { AgentdSection } from "./AgentdPageReads";
import { AgentdPageWorkspaces } from "./AgentdPageWorkspaces";
import { cloudMachinesAtom } from "./cloudMachines";
import { workerReadiness } from "./agentdVisibility.logic";
import { machineRows, type MachineRow } from "./machines.logic";
import { useAgentdState } from "./WorkerReadiness";

const DOT: Record<MachineRow["tone"], string> = {
  ok: "bg-success",
  busy: "bg-warning",
  off: "bg-muted-foreground/50",
  failed: "bg-destructive",
};

function PhaseLabel({ phase }: { readonly phase: MachineRow["phase"] }) {
  switch (phase) {
    case "connected":
      return <T>Connected</T>;
    case "connecting":
    case "reconnecting":
      return <T>Connecting</T>;
    case "error":
      return <T>Can’t connect</T>;
    case "unsupported":
      return <T>Needs an update</T>;
    case "available":
    case "offline":
      return <T>Offline</T>;
  }
}

function Row({
  row,
  note,
  details,
  children,
}: {
  readonly row: MachineRow;
  readonly note: ReactNode;
  /** What support asks for and the label hides, such as a Cloud workspace's own name. */
  readonly details?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
      <div className="flex min-w-0 items-center gap-2">
        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", DOT[row.tone])} />
        <EnvironmentMachineIcon kind={row.kind} className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate font-medium">{row.label}</span>
        {details === undefined ? null : (
          <span className="truncate text-muted-foreground text-xs">{details}</span>
        )}
        <span className="truncate text-muted-foreground">{note}</span>
      </div>
      {children}
    </li>
  );
}

/** This computer's row says whether LibraOS Engine can start workers here. */
function EngineNote({ environmentId }: { readonly environmentId: MachineRow["environmentId"] }) {
  const { state, status } = useAgentdState(environmentId);
  switch (workerReadiness({ engine: state, status, isRepo: undefined }).kind) {
    case "ready":
      return <T>Ready</T>;
    case "setup-required":
      return <T>Needs setup</T>;
    case "setup-failed":
      return <T>Setup failed</T>;
    case "unknown":
      return <T>Connected</T>;
  }
}

/**
 * The places work runs: this computer, the machines this app is connected to, and cloud
 * workspaces. The model gateways (API) are a different list, in Settings.
 */
export function MachinesPage() {
  const gt = useGT();
  const primary = usePrimaryEnvironmentId();
  const canRead = useEnvironmentScope(primary, AuthOrchestrationReadScope);
  const { environments } = useEnvironments();
  // A Cloud workspace's machine reads Cloud everywhere else; here it also says which it is.
  const cloudMachines = useAtomValue(cloudMachinesAtom);
  const reported = useAtomValue(environmentCatalog.catalogValueAtom).entries;
  const details = (environmentId: MachineRow["environmentId"]) => {
    const workspace = cloudMachines.get(environmentId)?.workspace;
    if (workspace === undefined) return undefined;
    const hostname = reported.get(environmentId)?.target.label;
    return hostname === undefined || hostname === workspace
      ? gt`Workspace ${{ workspace }}`
      : gt`Workspace ${{ workspace }} · ${{ hostname }}`;
  };
  const rows = machineRows(
    environments.map((environment) => ({
      environmentId: environment.environmentId,
      label: environment.label,
      phase: environment.connection.phase,
      kind: resolveEnvironmentMachineKind(environment.serverConfig),
    })),
    primary,
  );
  const engine = useAgentdState(canRead ? primary : null);
  // Workspaces are opened by LibraOS Engine on this computer; without it there is no list to read.
  const engineEnvironmentId = engine.status?.setUp ? primary : null;
  const workspaces = useAgentdWorkspaces(engineEnvironmentId);

  return (
    <AppRouteModal label={gt`Machines`}>
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-3 sm:px-7">
        <h1 className="text-lg font-semibold">
          <T>Machines</T>
        </h1>
        <div className="flex items-center gap-2">
          {engineEnvironmentId === null ? null : (
            <Button size="sm" variant="outline" onClick={workspaces.refresh}>
              <RefreshCwIcon />
              <T>Refresh</T>
            </Button>
          )}
          <AppRouteModalClose />
        </div>
      </header>
      <div className="min-h-0 grow overflow-y-auto scrollbar-gutter-both">
        <div className="mx-auto grid max-w-4xl gap-4 p-5 sm:p-7">
          <AgentdSection id="machines-connected" title={<T>Computers</T>}>
            {rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                <T>No environment is connected.</T>
              </p>
            ) : (
              <ul className="space-y-2 text-sm">
                {rows.map((row) => (
                  <Row
                    key={row.environmentId}
                    row={row}
                    details={details(row.environmentId)}
                    note={
                      row.here && row.phase === "connected" ? (
                        <EngineNote environmentId={row.environmentId} />
                      ) : (
                        <PhaseLabel phase={row.phase} />
                      )
                    }
                  >
                    {row.here ? (
                      <Button size="xs" variant="outline" render={<Link to="/agentd" />}>
                        <T>LibraOS Engine</T>
                      </Button>
                    ) : (
                      <Button
                        size="xs"
                        variant="outline"
                        render={<Link to="/settings/connections" />}
                      >
                        <T>Connection</T>
                      </Button>
                    )}
                  </Row>
                ))}
              </ul>
            )}
            <p className="text-sm text-muted-foreground">
              <T>
                Add another computer of yours in{" "}
                <Link className="underline" to="/settings/connections">
                  Settings
                </Link>
                .
              </T>
            </p>
          </AgentdSection>
          {engineEnvironmentId !== null ? (
            <AgentdPageWorkspaces environmentId={engineEnvironmentId} />
          ) : engine.state === "unknown" ? (
            <AgentdSection id="agentd-workspaces" title={<T>Cloud workspaces</T>}>
              <p className="text-sm text-muted-foreground" role="status">
                <T>Checking LibraOS Engine on this computer…</T>
              </p>
            </AgentdSection>
          ) : (
            <AgentdSection id="agentd-workspaces" title={<T>Cloud workspaces</T>}>
              <p className="text-sm text-muted-foreground">
                <T>
                  A cloud workspace is opened by LibraOS Engine on this computer.{" "}
                  <Link className="underline" to="/agentd">
                    Set up LibraOS Engine
                  </Link>{" "}
                  first.
                </T>
              </p>
            </AgentdSection>
          )}
        </div>
      </div>
    </AppRouteModal>
  );
}

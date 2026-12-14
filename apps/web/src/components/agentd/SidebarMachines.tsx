import { resolveEnvironmentMachineKind, type AgentdWorkspace } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T } from "gt-react";
import { CloudIcon } from "lucide-react";
import { useEffect, type ReactNode } from "react";

import { useAgentdStatus, useAgentdWorkspaces } from "~/lib/agentdState";
import { cn } from "~/lib/utils";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { machineRows, type MachineRow } from "./machines.logic";

const DOT: Record<MachineRow["tone"], string> = {
  ok: "bg-success",
  busy: "bg-warning",
  off: "bg-muted-foreground/50",
  failed: "bg-destructive",
};

const WORKSPACE_TONE: Record<AgentdWorkspace["state"], MachineRow["tone"]> = {
  creating: "busy",
  starting: "busy",
  running: "ok",
  saving: "busy",
  saved: "off",
  waking: "busy",
  saved_at_limit: "busy",
  unreachable: "failed",
};

// Engine answers from its own cache; the Machines page reads faster while it is open.
const POLL_MS = 30_000;

function Row({
  tone,
  icon,
  label,
}: {
  readonly tone: MachineRow["tone"];
  readonly icon: ReactNode;
  readonly label: string;
}) {
  return (
    <li>
      <Link
        to="/machines"
        className="flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-xs text-sidebar-foreground outline-hidden ring-ring hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset"
      >
        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", DOT[tone])} />
        {icon}
        <span className="min-w-0 flex-1 truncate">{label}</span>
      </Link>
    </li>
  );
}

/**
 * Where work runs: `here` (this computer's row, which says whether workers can start) first, then
 * connected computers and cloud workspaces, each with its state. With no other machine, `here`
 * stands alone, with no heading.
 */
export function SidebarMachines({ here }: { readonly here: ReactNode }) {
  const primary = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const others = machineRows(
    environments.map((environment) => ({
      environmentId: environment.environmentId,
      label: environment.label,
      phase: environment.connection.phase,
      kind: resolveEnvironmentMachineKind(environment.serverConfig),
    })),
    primary,
  ).filter((row) => !row.here);
  const setUp = useAgentdStatus(primary).data?.setUp === true;
  const list = useAgentdWorkspaces(setUp ? primary : null);
  const workspaces = list.data?.state === "listed" ? list.data.workspaces : [];
  const polling = workspaces.length > 0;
  const refresh = list.refresh;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a workspace is started, saved and stopped at its limit outside this app; read Engine's cached list again.
  useEffect(() => {
    if (!polling) return;
    const timer = window.setInterval(refresh, POLL_MS);
    return () => window.clearInterval(timer);
  }, [polling, refresh]);

  if (others.length === 0 && workspaces.length === 0) return here;
  const iconClass = "size-3.5 shrink-0 text-sidebar-muted-foreground";
  return (
    <nav aria-labelledby="sidebar-machines" className="group-data-[collapsible=icon]:hidden">
      <h3 id="sidebar-machines" className="px-2 pb-1 text-xs text-sidebar-muted-foreground">
        <T>Machines</T>
      </h3>
      <ul>
        <li>{here}</li>
        {others.map((row) => (
          <Row
            key={row.environmentId}
            tone={row.tone}
            icon={<EnvironmentMachineIcon kind={row.kind} className={iconClass} />}
            label={row.label}
          />
        ))}
        {workspaces.map((workspace) => (
          <Row
            key={workspace.name}
            tone={WORKSPACE_TONE[workspace.state]}
            icon={<CloudIcon aria-hidden className={iconClass} />}
            label={workspace.name}
          />
        ))}
      </ul>
    </nav>
  );
}

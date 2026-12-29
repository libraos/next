import type { AgentdWorkspaceRelayRoute } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useEffect, useEffectEvent, useRef } from "react";

import { environmentCatalog } from "~/connection/catalog";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { agentdEnvironment, useAgentdWorkspaces } from "../../lib/agentdState";
import { useLibraosGateway } from "../../lib/libraosGatewayState";
import { useAtomCommand } from "../../state/use-atom-command";
import { CloudAccountKeeper } from "./cloudAccounts";
import { CloudGatewayKeeper } from "./cloudGateway";
import { noteCloudMachine } from "./cloudMachines";
import { CloudReconnectKeeper } from "./cloudWake";
import { workspaceRoute } from "./workspaceConnect";

const READ_EVERY_MS = 60_000;

const isTagged = (error: unknown, tag: string) =>
  typeof error === "object" && error !== null && "_tag" in error && error._tag === tag;

/**
 * Removes the saved relay route of each workspace whose removal LibraOS confirmed, also when this
 * app was closed at that moment or the workspace's row is gone. The server keeps them until told.
 */
export function AgentdWorkspaceRoutesCleanup() {
  const environmentId = usePrimaryEnvironmentId();
  return environmentId === null || !window.desktopBridge ? null : (
    <>
      <RoutesCleanup environmentId={environmentId} />
      <CloudMachinesRead environmentId={environmentId} />
      <CloudGatewayKeeper engine={environmentId} />
      <CloudAccountKeeper engine={environmentId} />
      <CloudReconnectKeeper engine={environmentId} />
    </>
  );
}

/**
 * Asks Engine once which environment each of this computer's workspaces is, so one connected
 * before the app named them, or from the Machines page in another window, reads as Cloud too.
 * A status read runs nothing inside the workspace and never wakes it.
 */
function CloudMachinesRead({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const allowed = useAtomValue(agentdEnvironment.workspaceMachine.permissionAtom(environmentId));
  const signedIn = useLibraosGateway(environmentId, allowed).data?.account != null;
  const workspaces = useAgentdWorkspaces(allowed && signedIn ? environmentId : null).data;
  const run = useAtomCommand(agentdEnvironment.workspaceMachine, { reportFailure: false });
  const names =
    workspaces?.state === "listed"
      ? workspaces.workspaces.filter((workspace) => workspace.localKey).map(({ name }) => name)
      : [];
  const read = useRef(new Set<string>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads Engine's registration of each workspace once per session.
  useEffect(() => {
    for (const name of names) {
      if (read.current.has(name)) continue;
      read.current.add(name);
      void run({ environmentId, input: { name, action: "status" } }).then((result) => {
        if (result._tag === "Success" && result.value.kind === "status")
          noteCloudMachine(result.value);
      });
    }
  });
  return null;
}

function RoutesCleanup({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const allowed = useAtomValue(agentdEnvironment.workspaceMachine.permissionAtom(environmentId));
  const run = useAtomCommand(agentdEnvironment.workspaceMachine, { reportFailure: false });
  const removeRoute = useAtomCommand(environmentCatalog.removeRoute, { reportFailure: false });

  const drain = useEffectEvent(async () => {
    const read = await run({ environmentId, input: { action: "routes" } });
    if (read._tag !== "Success" || read.value.kind !== "routes") return;
    const removed: Array<AgentdWorkspaceRelayRoute> = [];
    for (const route of read.value.routes) {
      const saved = workspaceRoute(route.environmentId, route.relayHostId);
      const result = saved === null ? null : await removeRoute(saved);
      // An environment no longer saved here has no route left to remove.
      if (
        result === null ||
        result._tag === "Success" ||
        isTagged(squashAtomCommandFailure(result), "EnvironmentNotRegisteredError")
      )
        removed.push(route);
    }
    if (removed.length > 0) await run({ environmentId, input: { action: "routes", removed } });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the server's confirmed removals at start and once a minute; no animation.
  useEffect(() => {
    if (!allowed) return;
    void drain();
    const timer = window.setInterval(() => void drain(), READ_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [allowed]);

  return null;
}

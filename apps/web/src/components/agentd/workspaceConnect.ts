import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  ConnectionOnboarding,
  connectionRouteId,
  connectionRoutes,
} from "@t3tools/client-runtime/connection";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  AgentdWorkspaceError,
  AgentdWorkspaceMachine,
  AgentdWorkspaceMachineInput,
} from "@t3tools/contracts/agentd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { readRelayRouteFromUrl, relayBaseUrl, relayHostLabel } from "@t3tools/relay-session/route";
import { msg } from "gt-react";

import { environmentCatalog } from "~/connection/catalog";
import { connectPairing } from "~/connection/onboarding";
import { m } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readEnvironment } from "~/state/environments";
import { agentdEnvironment } from "../../lib/agentdState";
import { openLibraosSignInPage } from "../../lib/libraosGatewayState";
import { markCloudMachine } from "./cloudMachines";

export type WorkspaceRoute = ReturnType<typeof workspaceRoute>;

/** The saved relay route a workspace's confirmed removal takes away; never an SSH or other one. */
export function workspaceRoute(environmentId: string | null, relayHostId: string | undefined) {
  if (environmentId === null || !relayHostId || relayHostLabel(relayHostId) === null) return null;
  const id = EnvironmentId.make(environmentId);
  return {
    environmentId: id,
    routeId: ConnectionOnboarding.bearerConnectionId(id, relayBaseUrl({ hostId: relayHostId })),
  };
}

export const unansweredWorkspaceError = (): AgentdWorkspaceError => ({
  code: "failed",
  message: m(msg("LibraOS Engine didn’t finish the command.")),
});

type MachineAction = Extract<AgentdWorkspaceMachineInput, { name: string }>["action"];

/** How the steps reach Engine and this app: the card's hooks, or the app registry. */
export interface WorkspaceConnectCommands {
  readonly machine: (action: MachineAction) => Promise<AgentdWorkspaceMachine | null>;
  readonly pair: (
    input: Parameters<(typeof connectPairing)["run"]>[1],
  ) => Promise<AtomCommandResult<unknown, unknown>>;
  readonly removeRoute: (route: NonNullable<WorkspaceRoute>) => Promise<unknown>;
}

/** The commands through the app registry, for a flow that outlives any one card. */
export function workspaceConnectCommands(
  environmentId: EnvironmentId,
  name: string,
): WorkspaceConnectCommands {
  return {
    machine: async (action) => {
      const result = await runAtomCommand(
        appAtomRegistry,
        agentdEnvironment.workspaceMachine,
        { environmentId, input: { name, action } },
        { reportFailure: false },
      );
      return result._tag === "Success" ? result.value : null;
    },
    pair: (input) =>
      runAtomCommand(appAtomRegistry, connectPairing, input, { reportFailure: false }),
    removeRoute: (route) =>
      runAtomCommand(appAtomRegistry, environmentCatalog.removeRoute, route, {
        reportFailure: false,
      }),
  };
}

/**
 * Connect: the server inside the workspace becomes a relay host of the account, with a sign-in of
 * its own approved in the browser, and is added here through the relay. `onRegistered` runs once
 * this computer holds the registration, before pairing; `previous` is the route it last named.
 */
export async function connectWorkspaceMachine(input: {
  readonly name: string;
  readonly commands: WorkspaceConnectCommands;
  readonly previous: WorkspaceRoute;
  readonly onSignIn: (userCode: string | null) => void;
  readonly onRegistered?: (environmentId: EnvironmentId, route: WorkspaceRoute) => void;
}): Promise<
  | { readonly kind: "connected"; readonly environmentId: EnvironmentId }
  | { readonly kind: "error"; readonly error: AgentdWorkspaceError }
  /** Its server started, but this app couldn't add it: `reason` says why. */
  | { readonly kind: "unpaired"; readonly reason: string }
  | { readonly kind: "interrupted" }
> {
  const { commands } = input;
  let answer = await commands.machine("connect");
  if (answer?.kind === "signIn") {
    input.onSignIn(answer.userCode);
    openLibraosSignInPage(answer.verificationUriComplete);
    answer = await commands.machine("await");
    input.onSignIn(null);
  }
  if (answer?.kind !== "connected")
    return {
      kind: "error",
      error: answer?.kind === "error" ? answer.error : unansweredWorkspaceError(),
    };
  const registered = EnvironmentId.make(answer.environmentId);
  // Before pairing, so the new machine is named for its workspace from its first render.
  markCloudMachine(registered, input.name);
  const route = workspaceRoute(
    answer.environmentId,
    readRelayRouteFromUrl(answer.pairingUrl)?.hostId,
  );
  input.onRegistered?.(registered, route);
  // Saved under a host LibraOS dropped, the environment gets its new address first: with none left
  // it would go, and the unsent text in its chats with it.
  const saved = answer.replacedHostIds === undefined ? null : readEnvironment(registered);
  const savedIds = new Set(
    saved === null
      ? []
      : connectionRoutes(saved.entry).map(({ target }) => connectionRouteId(target)),
  );
  const replaced = (answer.replacedHostIds ?? []).flatMap((hostId) => {
    const old = workspaceRoute(registered, hostId);
    return old !== null && savedIds.has(old.routeId) ? [old] : [];
  });
  // A new host for the same environment (the old one is confirmed gone): its old route goes
  // first, or pairing would refuse the new address. The environment of a workspace that took
  // another identity stays, with its unsent text; what LibraOS revoked, the server's list removes.
  if (
    replaced.length === 0 &&
    input.previous !== null &&
    route !== null &&
    input.previous.environmentId === route.environmentId &&
    input.previous.routeId !== route.routeId
  )
    await commands.removeRoute(input.previous);
  // Only the environment the workspace's server named is added, never another the link leads to.
  const added = await commands.pair({
    pairingUrl: answer.pairingUrl,
    expectedEnvironmentId: registered,
    knownAddressOnly: replaced.length === 0,
  });
  if (added._tag === "Failure") {
    if (isAtomCommandInterrupted(added)) return { kind: "interrupted" };
    const error = squashAtomCommandFailure(added);
    return {
      kind: "unpaired",
      reason:
        error instanceof Error ? (thrownErrorMessage(error, m) ?? error.message) : String(error),
    };
  }
  for (const old of replaced) await commands.removeRoute(old);
  return { kind: "connected", environmentId: registered };
}

/**
 * After a wake that registered the workspace again (core#2268), under a relay host this app doesn't
 * know. What fails is said by whatever waits for the machine, and Reconnect tries it again.
 */
export const pairAfterWake = (engine: EnvironmentId, name: string) =>
  connectWorkspaceMachine({
    name,
    commands: workspaceConnectCommands(engine, name),
    previous: null,
    onSignIn: () => {},
  });

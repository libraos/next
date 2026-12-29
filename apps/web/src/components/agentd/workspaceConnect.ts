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
  AgentdWorkspaceActionResult,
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

interface WorkspaceConnectInput {
  readonly name: string;
  readonly commands: WorkspaceConnectCommands;
  readonly previous: WorkspaceRoute;
  /** Null for a Connect nobody asked for: one that needs the browser ends as `browser` instead. */
  readonly onSignIn: ((userCode: string | null) => void) | null;
  readonly onRegistered?: (environmentId: EnvironmentId, route: WorkspaceRoute) => void;
  /** Whether the machine is still to be added, asked before pairing, which also switches it on. */
  readonly wanted?: () => boolean;
}

export type WorkspaceConnected =
  | { readonly kind: "connected"; readonly environmentId: EnvironmentId }
  | { readonly kind: "error"; readonly error: AgentdWorkspaceError }
  /** Its server started, but this app couldn't add it: `reason` says why. */
  | { readonly kind: "unpaired"; readonly reason: string }
  | { readonly kind: "interrupted" }
  | { readonly kind: "browser" };

/** Who is told how a Connect goes, and what they have been told so far. */
interface ConnectFollowed {
  readonly told: Set<Pick<WorkspaceConnectInput, "onSignIn" | "onRegistered">>;
  signIn: Extract<AgentdWorkspaceMachine, { kind: "signIn" }> | null;
  registered: readonly [EnvironmentId, WorkspaceRoute] | null;
}

// By workspace, whose name is its own on this computer.
const connects = new Map<
  string,
  { readonly run: Promise<WorkspaceConnected>; readonly followed: ConnectFollowed }
>();
const wakes = new Map<string, Promise<WorkspaceWoken>>();

type WorkspaceWoken = AtomCommandResult<AgentdWorkspaceActionResult, unknown>;

/** The wake registered the workspace again, so this app has to pair with it (`pairAfterWake`). */
export const isRegisteredAgain = (woken: WorkspaceWoken): boolean =>
  woken._tag === "Success" &&
  woken.value.kind === "workspace" &&
  woken.value.registeredAgain === true;

/** Runs a workspace's wake, and its pairing after that, or joins the one under way. */
export function wakeOnce(
  name: string,
  wake: () => Promise<WorkspaceWoken>,
): Promise<WorkspaceWoken> {
  const under = wakes.get(name);
  if (under !== undefined) return under;
  const run = wake().finally(() => wakes.delete(name));
  wakes.set(name, run);
  return run;
}

/**
 * Connect: the server inside the workspace becomes a relay host of the account, with a sign-in of
 * its own approved in the browser, and is added here through the relay. `onRegistered` runs once
 * this computer holds the registration, before pairing; `previous` is the route it last named.
 * One at a time for each workspace: another joins it, and it waits for a wake under way.
 */
export async function connectWorkspaceMachine(
  input: WorkspaceConnectInput,
): Promise<WorkspaceConnected> {
  await wakes.get(input.name)?.catch(() => null);
  return connectOnce(input);
}

async function connectOnce(input: WorkspaceConnectInput): Promise<WorkspaceConnected> {
  const under = connects.get(input.name);
  if (under !== undefined) {
    const { run, followed } = under;
    followed.told.add(input);
    if (followed.registered !== null) input.onRegistered?.(...followed.registered);
    if (followed.signIn !== null && input.onSignIn !== null) {
      input.onSignIn(followed.signIn.userCode);
      // The page it opened can be closed by now.
      openLibraosSignInPage(followed.signIn.verificationUriComplete);
    }
    const answer = await run;
    // Nobody had asked for that one, and it stopped at the browser.
    return answer.kind === "browser" && input.onSignIn !== null ? connectOnce(input) : answer;
  }
  const followed: ConnectFollowed = { told: new Set([input]), signIn: null, registered: null };
  const run = connectSteps(input, followed).finally(() => connects.delete(input.name));
  connects.set(input.name, { run, followed });
  return run;
}

async function connectSteps(
  input: WorkspaceConnectInput,
  followed: ConnectFollowed,
): Promise<WorkspaceConnected> {
  const { commands } = input;
  let answer = await commands.machine("connect");
  if (answer?.kind === "signIn") {
    const asking = [...followed.told].some(({ onSignIn }) => onSignIn !== null);
    if (!asking) return { kind: "browser" };
    followed.signIn = answer;
    for (const { onSignIn } of followed.told) onSignIn?.(answer.userCode);
    openLibraosSignInPage(answer.verificationUriComplete);
    answer = await commands.machine("await");
    followed.signIn = null;
    for (const { onSignIn } of followed.told) onSignIn?.(null);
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
  followed.registered = [registered, route];
  for (const { onRegistered } of followed.told) onRegistered?.(registered, route);
  if (input.wanted?.() === false) return { kind: "interrupted" };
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
  connectOnce({
    name,
    commands: workspaceConnectCommands(engine, name),
    previous: null,
    onSignIn: () => {},
  });

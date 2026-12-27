import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, RunId } from "@t3tools/contracts/baseSchemas";
import {
  type LibraosGatewayAccount,
  type LibraosGatewayCheckout,
  LibraosGatewayError,
  type LibraosCloudRouteSetting,
  type LibraosGatewaySignIn,
  type LibraosGatewayStatus,
  type LibraosPlanResetRefusal,
} from "@t3tools/contracts/libraosGateway";
import type { LibraosTeamRole } from "@t3tools/contracts/libraosTeams";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useGT, useMessages } from "gt-react";
import { useContext, useEffect, useState } from "react";

import {
  COMPANY_ACCOUNTS_KEY,
  CompanyAccounts,
  NO_ACCOUNTS,
  withoutNoCompany,
} from "../components/agentd/companyCloud.logic";
import { connectionAtomRuntime } from "../connection/runtime";
import { writeLocalStorageValue } from "../hooks/useLocalStorage";
import { readLocalApi } from "../localApi";
import { usePrimaryEnvironment } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { useEnvironmentScope } from "../state/session";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { agentdEnvironment } from "./agentdState";
import {
  gatewayUsageQuery,
  isLibraosGatewayUsable,
  libraosAccountKey,
  libraosGatewayAgentsChecked,
  type LibraosSignInAttempt,
  libraosSignInView,
} from "./libraosGatewayState.logic";

// The LibraOS Gateway on one environment. The server keeps the key; clients learn only whether it
// is connected and which models it may use.

const scheduler = createAtomCommandScheduler();

const gatewayAgentsChecked = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) =>
    libraosGatewayAgentsChecked(get(serverEnvironment.providersValueAtom(environmentId))),
  ).pipe(Atom.withLabel(`environment-data:libraos-gateway:agents-checked:${environmentId}`)),
);

// A provider refresh can find the key refused or its models changed; the card and the picker
// must not disagree until the status goes stale. A refresh from a subscription in a reader's
// builder rebuilt the reader inside the listener loop, which then ran forever.
const status = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:libraos-gateway:status",
  tag: WS_METHODS.libraosGatewayStatus,
  staleTimeMs: 60_000,
  refreshTrigger: ({ environmentId }) => gatewayAgentsChecked(environmentId),
});

const liveStatus = (environmentId: EnvironmentId) => status({ environmentId, input: {} });

// Whose key is connected and whether that is an Enterprise account. Another client's switch shows
// here only as a change of it, and what was read for the account before says nothing of this one.
const gatewayAccount = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const now = Option.getOrNull(AsyncResult.value(get(liveStatus(environmentId))));
    return now?.connected === true
      ? `${now.enterprise === true}\n${libraosAccountKey(now.account)}`
      : null;
  }).pipe(Atom.withLabel(`environment-data:libraos-gateway:account:${environmentId}`)),
);

/** When the status last answered; a read under way or failed since leaves it as it was. */
const statusReadAt = (environmentId: EnvironmentId, get: <A>(atom: Atom.Atom<A>) => A) => {
  const result = get(liveStatus(environmentId));
  const last = AsyncResult.isFailure(result) ? Option.getOrNull(result.previousSuccess) : result;
  return last !== null && AsyncResult.isSuccess(last) ? last.timestamp : null;
};

interface AnsweredAccount {
  /** Null for nobody, or a pasted key. */
  readonly account: LibraosGatewayAccount | null;
  /** The person's on it, which only a switch's answer says. */
  readonly role: LibraosTeamRole | null;
  /** The status read before the answer, which still names the account before it. */
  readonly statusReadAt: number | null;
  readonly at: number;
}
const lastAnswer = Atom.family((environmentId: EnvironmentId) =>
  Atom.make<AnsweredAccount | null>(null).pipe(
    Atom.keepAlive,
    Atom.withLabel(`environment-data:libraos-gateway:last-answer:${environmentId}`),
  ),
);
const answeredAccount = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const last = get(lastAnswer(environmentId));
    return last?.statusReadAt === statusReadAt(environmentId, get) ? last : null;
  }).pipe(Atom.withLabel(`environment-data:libraos-gateway:answered-account:${environmentId}`)),
);
const answeredAt = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => get(lastAnswer(environmentId))?.at ?? null).pipe(
    Atom.withLabel(`environment-data:libraos-gateway:answered-at:${environmentId}`),
  ),
);
const switchedAccount = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const answered = get(answeredAccount(environmentId));
    return answered === null || answered.role === null
      ? null
      : { account: libraosAccountKey(answered.account), role: answered.role };
  }).pipe(Atom.withLabel(`environment-data:libraos-gateway:switched-account:${environmentId}`)),
);
const signedIn = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const answered = get(answeredAccount(environmentId));
    if (answered !== null) return answered.account;
    return Option.getOrUndefined(AsyncResult.value(get(liveStatus(environmentId))))?.account;
  }).pipe(Atom.withLabel(`environment-data:libraos-gateway:signed-in:${environmentId}`)),
);

/** What a sign-in, sign-out or switch here answered counts from now, before the status is read. */
const noteAnswer = (
  environmentId: EnvironmentId,
  registry: AtomRegistry.AtomRegistry,
  answer: Pick<AnsweredAccount, "account" | "role">,
) => {
  registry.set(lastAnswer(environmentId), {
    ...answer,
    statusReadAt: statusReadAt(environmentId, (atom) => registry.get(atom)),
    at: Date.now(),
  });
  // At once, so that no list asked for before this answer comes in after it (core#2181).
  registry.refresh(agentdEnvironment.workspaces({ environmentId, input: {} }));
};

// Console's balance for the connected key. No timer: it is read again when the window regains
// focus, which is also when someone comes back from paying in the browser. It names the plan, so
// a change to Enterprise or back reads it again: a read on focus can beat the plans to the server.
const credits = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:libraos-gateway:credits",
  tag: WS_METHODS.libraosGatewayCredits,
  staleTimeMs: 60_000,
  refreshTrigger: ({ environmentId }) => gatewayAccount(environmentId),
});

// Console's plans, read again on focus like the balance: someone may come back from subscribing.
const plans = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:libraos-gateway:plans",
  tag: WS_METHODS.libraosGatewayPlans,
  staleTimeMs: 60_000,
});

// The account's usage limit resets; only the LibraOS card reads them, and a use reads them again.
const planResets = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:libraos-gateway:plan-resets",
  tag: WS_METHODS.libraosGatewayPlanResets,
  staleTimeMs: 60_000,
});

// Each person's use of the Team plan; only Settings → Team reads it, for the team's owner.
const teamUsage = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:libraos-gateway:team-usage",
  tag: WS_METHODS.libraosGatewayTeamUsage,
  staleTimeMs: 60_000,
});

// The person's accounts and Teams (libraos/cloud#864): the switcher and All teams read them, and a
// switch or a change to the Team reads them again.
const teamAccounts = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:libraos-gateway:team-accounts",
  tag: WS_METHODS.libraosGatewayTeamAccounts,
  staleTimeMs: 60_000,
  refreshTrigger: ({ environmentId }) => gatewayAccount(environmentId),
});
const teamsSummary = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:libraos-gateway:teams-summary",
  tag: WS_METHODS.libraosGatewayTeamsSummary,
  staleTimeMs: 60_000,
});
const team = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:libraos-gateway:team",
  tag: WS_METHODS.libraosGatewayTeam,
  staleTimeMs: 60_000,
});

/** For the company gateway's default place of a new chat, which also reads outside a view. */
export const libraosGatewayQueries = {
  status: liveStatus,
  credits: (environmentId: EnvironmentId) => credits({ environmentId, input: {} }),
  /** The account a switch here connected, until the status is read after it; else null. */
  switchedAccount,
  /** As `switchedAccount`, also after a sign-in or a sign-out. */
  answeredAccount,
  /** When the last sign-in, sign-out or switch here was answered; null for none since the start. */
  answeredAt,
  /**
   * Who is signed in now, by the last sign-in, sign-out or switch here, else by the status: null
   * for nobody, or a pasted key; undefined while neither says.
   */
  signedIn,
};

/** @public for libraosTeamsState, which reads the team atoms. */
export const libraosTeamQueries = { teamAccounts, teamsSummary, team };

// One listener per read and environment however many views show it, and one read per few seconds
// at most: moving between windows fires focus often.
const FOCUS_REFRESH_FLOOR_MS = 5_000;
const focusWatchers = new Map<string, { count: number; readonly stop: () => void }>();

function watchFocus(key: string, refresh: () => void): () => void {
  let watcher = focusWatchers.get(key);
  if (watcher === undefined) {
    let readAt = 0;
    const onFocus = () => {
      const now = Date.now();
      if (now - readAt < FOCUS_REFRESH_FLOOR_MS) return;
      readAt = now;
      refresh();
    };
    window.addEventListener("focus", onFocus);
    watcher = { count: 0, stop: () => window.removeEventListener("focus", onFocus) };
    focusWatchers.set(key, watcher);
  }
  watcher.count += 1;
  const current = watcher;
  return () => {
    current.count -= 1;
    if (current.count > 0) return;
    current.stop();
    focusWatchers.delete(key);
  };
}

const refreshStatus = (
  target: { readonly environmentId: EnvironmentId },
  registry: { readonly refresh: <A>(atom: Atom.Atom<A>) => void },
) =>
  Effect.sync(() => {
    registry.refresh(status({ environmentId: target.environmentId, input: {} }));
    registry.refresh(credits({ environmentId: target.environmentId, input: {} }));
    registry.refresh(plans({ environmentId: target.environmentId, input: {} }));
    registry.refresh(planResets({ environmentId: target.environmentId, input: {} }));
    registry.refresh(teamUsage({ environmentId: target.environmentId, input: {} }));
    registry.refresh(teamAccounts({ environmentId: target.environmentId, input: {} }));
    registry.refresh(teamsSummary({ environmentId: target.environmentId, input: {} }));
    registry.refresh(team({ environmentId: target.environmentId, input: {} }));
  });

// A key set or taken out here answers with the status after it.
const settleAccount = (
  target: { readonly environmentId: EnvironmentId },
  registry: AtomRegistry.AtomRegistry,
  exit: Exit.Exit<LibraosGatewayStatus, unknown>,
) =>
  Effect.sync(() => {
    if (Exit.isSuccess(exit))
      noteAnswer(target.environmentId, registry, { account: exit.value.account, role: null });
  }).pipe(Effect.andThen(refreshStatus(target, registry)));

// A sign-in sets a gateway the person had removed again, so that there was none says nothing now.
const forgetNoCompany = () =>
  writeLocalStorageValue(COMPANY_ACCOUNTS_KEY, withoutNoCompany, NO_ACCOUNTS, CompanyAccounts);

// A change to the Team's people, invites or seats moves its view, All teams and the balance.
const refreshTeam = (
  target: { readonly environmentId: EnvironmentId },
  registry: { readonly refresh: <A>(atom: Atom.Atom<A>) => void },
) =>
  Effect.sync(() => {
    registry.refresh(team({ environmentId: target.environmentId, input: {} }));
    registry.refresh(teamsSummary({ environmentId: target.environmentId, input: {} }));
    registry.refresh(teamAccounts({ environmentId: target.environmentId, input: {} }));
    registry.refresh(teamUsage({ environmentId: target.environmentId, input: {} }));
    registry.refresh(credits({ environmentId: target.environmentId, input: {} }));
  });

// A reset moves the plan's windows, which the balance carries, and the grant into History.
const refreshAfterReset = (
  target: { readonly environmentId: EnvironmentId },
  registry: { readonly refresh: <A>(atom: Atom.Atom<A>) => void },
) =>
  Effect.sync(() => {
    registry.refresh(credits({ environmentId: target.environmentId, input: {} }));
    registry.refresh(planResets({ environmentId: target.environmentId, input: {} }));
    // The Usage page's windows are LibraOS Engine's reading of the account, kept for a minute.
    registry.refresh(
      agentdEnvironment.cloudBalance({
        environmentId: target.environmentId,
        input: { cwd: null, includeBalance: true },
      }),
    );
  });

const libraosGatewayEnvironment = {
  status,
  connect: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:libraos-gateway:connect",
    tag: WS_METHODS.libraosGatewayConnect,
    scheduler,
    onSettled: settleAccount,
  }),
  disconnect: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:libraos-gateway:disconnect",
    tag: WS_METHODS.libraosGatewayDisconnect,
    scheduler,
    onSettled: settleAccount,
  }),
  signInStart: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:libraos-gateway:sign-in-start",
    tag: WS_METHODS.libraosGatewaySignInStart,
    scheduler,
    onSettled: refreshStatus,
  }),
  // Not on the scheduler: it stays open until the sign-in ends, and Cancel must not queue behind it.
  signInWait: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:libraos-gateway:sign-in-wait",
    tag: WS_METHODS.libraosGatewaySignInWait,
    onSettled: (target, registry, exit) =>
      Effect.sync(() => {
        if (Exit.isSuccess(exit)) forgetNoCompany();
      }).pipe(Effect.andThen(settleAccount(target, registry, exit))),
  }),
  signInCancel: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:libraos-gateway:sign-in-cancel",
    tag: WS_METHODS.libraosGatewaySignInCancel,
    onSettled: refreshStatus,
  }),
  checkout: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:libraos-gateway:checkout",
    tag: WS_METHODS.libraosGatewayCheckout,
  }),
  planCheckout: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:libraos-gateway:plan-checkout",
    tag: WS_METHODS.libraosGatewayPlanCheckout,
  }),
  // Console answers the new setting in its route block: the balance is read again after.
  setCloudRoute: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:libraos-gateway:set-cloud-route",
    tag: WS_METHODS.libraosGatewaySetCloudRoute,
    scheduler,
    onSettled: refreshStatus,
  }),
  // The balance carries the setting as `plan.overage`: it is read again after.
  setPlanOverage: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:libraos-gateway:set-plan-overage",
    tag: WS_METHODS.libraosGatewaySetPlanOverage,
    scheduler,
    onSettled: refreshStatus,
  }),
  // Read again after a refusal too: a grant used or expired meanwhile moves into History.
  applyPlanReset: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:libraos-gateway:use-plan-reset",
    tag: WS_METHODS.libraosGatewayUsePlanReset,
    scheduler,
    onSettled: refreshAfterReset,
  }),
  // A switch connects another key: everything the old one read is read again.
  switchTeam: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:libraos-gateway:switch-team",
    tag: WS_METHODS.libraosGatewaySwitchTeam,
    scheduler,
    onSettled: (target, registry, exit) =>
      Effect.sync(() => {
        if (!Exit.isSuccess(exit)) return;
        const { environmentId } = target;
        const { accountId, name, role } = exit.value.account;
        // As the server keeps it: the same person, on the account Console answered with.
        const email = registry.get(signedIn(environmentId))?.email ?? "";
        noteAnswer(environmentId, registry, {
          account: { email, workspace: name, accountId },
          role,
        });
        // The server ended a sign-in that still waited for the account before.
        const attempt = registry.get(signInAttempt(environmentId));
        if (attempt.phase === "waiting" || attempt.phase === "failed")
          registry.set(signInAttempt(environmentId), {
            phase: "idle",
            ended: attempt.phase === "waiting" ? attempt.signIn.userCode : null,
          });
      }).pipe(Effect.andThen(refreshStatus(target, registry))),
  }),
  // A dry run only prices the invite; one sent moves the Team.
  teamInvite: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:libraos-gateway:team-invite",
    tag: WS_METHODS.libraosGatewayTeamInvite,
    onSettled: (target, registry) =>
      target.input.dryRun ? Effect.void : refreshTeam(target, registry),
  }),
  teamRevokeInvite: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:libraos-gateway:team-revoke-invite",
    tag: WS_METHODS.libraosGatewayTeamRevokeInvite,
    scheduler,
    onSettled: refreshTeam,
  }),
  teamRemoveMember: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:libraos-gateway:team-remove-member",
    tag: WS_METHODS.libraosGatewayTeamRemoveMember,
    scheduler,
    onSettled: refreshTeam,
  }),
  teamSetMemberLimit: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:libraos-gateway:team-set-member-limit",
    tag: WS_METHODS.libraosGatewayTeamSetMemberLimit,
    scheduler,
    onSettled: refreshTeam,
  }),
  // The owner's seat decides whether this key may use models: the status is read again too.
  teamSetBillingOnly: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:libraos-gateway:team-set-billing-only",
    tag: WS_METHODS.libraosGatewayTeamSetBillingOnly,
    scheduler,
    onSettled: refreshStatus,
  }),
  teamSetInviteByLink: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:libraos-gateway:team-set-invite-by-link",
    tag: WS_METHODS.libraosGatewayTeamSetInviteByLink,
    scheduler,
    onSettled: refreshTeam,
  }),
  newTeam: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:libraos-gateway:new-team",
    tag: WS_METHODS.libraosGatewayNewTeam,
  }),
};

/** @public for libraosTeamsState, which runs the team commands. */
export const libraosTeamCommands = {
  switchTeam: libraosGatewayEnvironment.switchTeam,
  teamInvite: libraosGatewayEnvironment.teamInvite,
  teamRevokeInvite: libraosGatewayEnvironment.teamRevokeInvite,
  teamRemoveMember: libraosGatewayEnvironment.teamRemoveMember,
  teamSetMemberLimit: libraosGatewayEnvironment.teamSetMemberLimit,
  teamSetBillingOnly: libraosGatewayEnvironment.teamSetBillingOnly,
  teamSetInviteByLink: libraosGatewayEnvironment.teamSetInviteByLink,
  newTeam: libraosGatewayEnvironment.newTeam,
};

/** The environment gateways are set up on: `target`, else the primary one; null if unreadable. */
export function useGatewayEnvironment(
  target: EnvironmentId | null | undefined,
): EnvironmentId | null {
  const primary = usePrimaryEnvironment();
  const environmentId = target === undefined ? (primary?.environmentId ?? null) : target;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  return canRead ? environmentId : null;
}

/**
 * The environment the Gateway is set up on (the primary one unless named) and its status, read
 * only while `enabled`.
 */
export function useLibraosGateway(target?: EnvironmentId | null, enabled = true) {
  const environmentId = useGatewayEnvironment(target);
  const query = useEnvironmentQuery(
    environmentId === null || !enabled ? null : liveStatus(environmentId),
    useMessages(),
  );
  return { environmentId, ...query };
}

/**
 * Whether agentd can price a `$` budget here: the Gateway is connected on this environment and
 * serves its key.
 * @public for the Hand to a worker dialog (#78).
 */
export function useLibraosGatewayConnected(target?: EnvironmentId | null): boolean {
  return isLibraosGatewayUsable(useLibraosGateway(target).data);
}

export function useLibraosGatewayCommands(environmentId: EnvironmentId | null) {
  const canChange = useAtomValue(
    libraosGatewayEnvironment.connect.permissionAtom(environmentId ?? null),
  );
  // The panel says what failed itself, beside the key field.
  const options = { reportFailure: false } as const;
  return {
    canChange,
    connect: useAtomCommand(libraosGatewayEnvironment.connect, options),
    disconnect: useAtomCommand(libraosGatewayEnvironment.disconnect, options),
    signInStart: useAtomCommand(libraosGatewayEnvironment.signInStart, options),
    signInWait: useAtomCommand(libraosGatewayEnvironment.signInWait, options),
    signInCancel: useAtomCommand(libraosGatewayEnvironment.signInCancel, options),
  };
}

/**
 * The connected key's balance (null data while none is connected, or Console has no balance to
 * give), read again when the window regains focus; never on a timer, and only while `enabled`.
 * `missingScope`: the key may not read usage at all.
 */
export function useLibraosCredits(target?: EnvironmentId | null, enabled = true) {
  const gateway = useLibraosGateway(target, enabled);
  const environmentId = gateway.environmentId;
  const connected = gateway.data?.connected === true;
  const registry = useContext(RegistryContext);
  const query = useEnvironmentQuery(
    connected && environmentId !== null ? credits({ environmentId, input: {} }) : null,
    useMessages(),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the balance again when the window regains focus, as when someone comes back from paying in the browser
  useEffect(() => {
    if (!connected || environmentId === null) return;
    return watchFocus(`credits:${environmentId}`, () => {
      // Another client can have switched meanwhile: the balance alone wouldn't say whose it is.
      registry.refresh(liveStatus(environmentId));
      registry.refresh(credits({ environmentId, input: {} }));
    });
  }, [connected, environmentId, registry]);
  return {
    environmentId,
    connected,
    isConnectionPending: gateway.isPending,
    ...gatewayUsageQuery(query),
  };
}

/** Reads this computer's plan use again once for each run (`stopped`) a plan's limit stopped. */
export function useRefreshLibraosPlan(stopped: RunId | null) {
  const environmentId = usePrimaryEnvironment()?.environmentId ?? null;
  const registry = useContext(RegistryContext);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the refusal arrives from the server, and says the use read before is behind
  useEffect(() => {
    if (stopped === null || environmentId === null) return;
    registry.refresh(credits({ environmentId, input: {} }));
  }, [stopped, environmentId, registry]);
}

/**
 * Console's plans for the connected key's account (null data while none is connected, or Console
 * sells none), read again when the window regains focus; never on a timer.
 */
export function useLibraosPlans(target?: EnvironmentId | null) {
  const gateway = useLibraosGateway(target);
  const environmentId = gateway.environmentId;
  const connected = gateway.data?.connected === true;
  const registry = useContext(RegistryContext);
  const query = useEnvironmentQuery(
    connected && environmentId !== null ? plans({ environmentId, input: {} }) : null,
    useMessages(),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the plans again when the window regains focus, as when someone comes back from subscribing in the browser
  useEffect(() => {
    if (!connected || environmentId === null) return;
    return watchFocus(`plans:${environmentId}`, () =>
      registry.refresh(plans({ environmentId, input: {} })),
    );
  }, [connected, environmentId, registry]);
  return { environmentId, connected, ...gatewayUsageQuery(query) };
}

/**
 * The connected key's account's usage limit resets: null data while none is connected, or from a
 * Console without resets (404), which shows nothing.
 */
export function useLibraosPlanResets(target?: EnvironmentId | null) {
  const gateway = useLibraosGateway(target);
  const environmentId = gateway.environmentId;
  const connected = gateway.data?.connected === true;
  const query = useEnvironmentQuery(
    connected && environmentId !== null ? planResets({ environmentId, input: {} }) : null,
    useMessages(),
  );
  return { environmentId, connected, ...gatewayUsageQuery(query) };
}

/**
 * Each person's use of the connected account's Team plan: null data while none is connected, for
 * a team member's key, or from a Console without it. Read again when the window regains focus.
 */
export function useLibraosTeamUsage(target?: EnvironmentId | null) {
  const gateway = useLibraosGateway(target);
  const environmentId = gateway.environmentId;
  const connected = gateway.data?.connected === true;
  const registry = useContext(RegistryContext);
  const query = useEnvironmentQuery(
    connected && environmentId !== null ? teamUsage({ environmentId, input: {} }) : null,
    useMessages(),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads each person's use again when the window regains focus, as when the owner comes back from changing limits in Console
  useEffect(() => {
    if (!connected || environmentId === null) return;
    return watchFocus(`team-usage:${environmentId}`, () =>
      registry.refresh(teamUsage({ environmentId, input: {} })),
    );
  }, [connected, environmentId, registry]);
  return { environmentId, connected, ...gatewayUsageQuery(query) };
}

/**
 * Uses one of the account's resets. `apply` resolves to `used`, Console's refusal code, `failed`
 * with `error` holding what went wrong, or null while a use is under way.
 */
export function useApplyLibraosPlanReset(environmentId: EnvironmentId | null) {
  const gt = useGT();
  const m = useMessages();
  const canApply = useAtomValue(
    libraosGatewayEnvironment.applyPlanReset.permissionAtom(environmentId ?? null),
  );
  const applyPlanReset = useAtomCommand(libraosGatewayEnvironment.applyPlanReset, {
    reportFailure: false,
  });
  const [state, setState] = useState<{
    readonly applying: string | null;
    readonly error: string | null;
  }>({ applying: null, error: null });
  const apply = async (id: string): Promise<"used" | LibraosPlanResetRefusal | "failed" | null> => {
    if (environmentId === null || state.applying !== null) return null;
    setState({ applying: id, error: null });
    const result = await applyPlanReset({ environmentId, input: { id } });
    if (result._tag === "Failure") {
      setState({
        applying: null,
        error:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ||
          gt`Could not reach this environment.`,
      });
      return "failed";
    }
    setState({ applying: null, error: null });
    return "used" in result.value ? "used" : result.value.refused;
  };
  return { canApply, apply, ...state };
}

// The sign-in a click started outlives the row or card that started it: the page shows the waiting
// view in their place.
const signInAttempt = Atom.family((environmentId: EnvironmentId) =>
  Atom.make<LibraosSignInAttempt>({ phase: "idle", ended: null }).pipe(
    Atom.keepAlive,
    Atom.withLabel(`environment-data:libraos-gateway:sign-in-attempt:${environmentId}`),
  ),
);
const noSignInAttempt = Atom.make<LibraosSignInAttempt>({ phase: "idle", ended: null }).pipe(
  Atom.withLabel("environment-data:libraos-gateway:sign-in-attempt:none"),
);
const noAnsweredAccount = Atom.make<AnsweredAccount | null>(null).pipe(
  Atom.withLabel("environment-data:libraos-gateway:answered-account:none"),
);
let lastSignInAttempt = 0;
const nextSignInAttempt = () => ++lastSignInAttempt;
const signInWaits = new Map<EnvironmentId, number>();

const isGatewayError = Schema.is(LibraosGatewayError);

/** `stay`: the view a sign-in was started from has no page to hand back to, so its end is enough. */
type AfterSignIn = "handBack" | "stay";

const opensBrowserItself = () => typeof window !== "undefined" && Boolean(window.desktopBridge);

/** Opens LibraOS's sign-in page: the desktop's browser, or a new tab from a click on the web. */
export function openLibraosSignInPage(url: string) {
  if (opensBrowserItself()) {
    void readLocalApi()
      ?.shell.openExternal(url)
      .catch(() => undefined);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

/**
 * The device sign-in one click starts: the browser opens at LibraOS's approval page at once (a tab
 * opened during the click on the web, which a browser would block after an await), and the page
 * shows `view` until it ends. `view` is null while there is nothing to wait for.
 */
export function useLibraosSignIn(target?: EnvironmentId | null) {
  const gt = useGT();
  const m = useMessages();
  const gateway = useLibraosGateway(target);
  const environmentId = gateway.environmentId;
  const registry = useContext(RegistryContext);
  const { canChange, signInStart, signInWait, signInCancel } =
    useLibraosGatewayCommands(environmentId);
  const attempt = useAtomValue(
    environmentId === null ? noSignInAttempt : signInAttempt(environmentId),
  );
  const answered = useAtomValue(
    environmentId === null ? noAnsweredAccount : answeredAccount(environmentId),
  );
  const pending = gateway.data?.signIn ?? null;
  const view = libraosSignInView(attempt, pending);
  const failure = (result: Parameters<typeof squashAtomCommandFailure>[0]) => {
    const cause = squashAtomCommandFailure(result);
    const otherAccount = isGatewayError(cause) && cause.code === "other_account";
    return {
      error: otherAccount
        ? gt`You approved the sign-in for another team. In LibraOS Console, switch to the team you use here, then try again.`
        : thrownErrorMessage(cause, m) || gt`Could not reach this environment.`,
      otherAccount,
    };
  };

  const set = (target: EnvironmentId, next: LibraosSignInAttempt, onlyId?: number) => {
    const atom = signInAttempt(target);
    const current = registry.get(atom);
    // A later click or a Cancel owns the view; an older sign-in's answer leaves it alone.
    if (onlyId !== undefined && (!("id" in current) || current.id !== onlyId)) return;
    registry.set(atom, next);
  };

  const wait = async (
    target: EnvironmentId,
    id: number,
    signIn: LibraosGatewaySignIn,
    after: AfterSignIn,
  ) => {
    signInWaits.set(target, (signInWaits.get(target) ?? 0) + 1);
    const result = await signInWait({ environmentId: target, input: {} });
    signInWaits.set(target, (signInWaits.get(target) ?? 1) - 1);
    set(
      target,
      result._tag === "Failure"
        ? { phase: "failed", id, ...failure(result), hadCode: true }
        : after === "stay"
          ? { phase: "idle", ended: signIn.userCode }
          : { phase: "done", id, ended: signIn.userCode },
      id,
    );
  };

  const start = async (after: AfterSignIn = "handBack") => {
    if (environmentId === null || !canChange) return;
    const desktop = opensBrowserItself();
    const tab = desktop ? null : window.open("", "_blank");
    if (tab !== null) tab.opener = null;
    const id = nextSignInAttempt();
    set(environmentId, { phase: "starting", id });
    const result = await signInStart({ environmentId, input: { purpose: "connect" } });
    if (result._tag === "Failure") {
      tab?.close();
      set(environmentId, { phase: "failed", id, ...failure(result), hadCode: false }, id);
      return;
    }
    const signIn = result.value;
    const now = registry.get(signInAttempt(environmentId));
    if (!("id" in now) || now.id !== id) {
      tab?.close();
      // Cancelled while the code was on its way; a later click's sign-in is left running.
      if (now.phase !== "idle") return;
      set(environmentId, { phase: "idle", ended: signIn.userCode });
      await signInCancel({ environmentId, input: {} });
      return;
    }
    if (tab !== null) tab.location.href = signIn.verificationUriComplete;
    else if (desktop) openLibraosSignInPage(signIn.verificationUriComplete);
    set(environmentId, { phase: "waiting", id, signIn, opened: tab !== null || desktop }, id);
    void wait(environmentId, id, signIn, after);
  };

  /** Follows a sign-in the server is already running, as after a reload. */
  const follow = (signIn: LibraosGatewaySignIn, after: AfterSignIn = "handBack") => {
    if (environmentId === null || (signInWaits.get(environmentId) ?? 0) > 0) return;
    const id = nextSignInAttempt();
    set(environmentId, { phase: "waiting", id, signIn, opened: false });
    void wait(environmentId, id, signIn, after);
  };

  const cancel = async () => {
    if (environmentId === null) return;
    const ended = view?.kind === "waiting" ? view.signIn.userCode : null;
    set(environmentId, { phase: "idle", ended });
    if (ended === null) return;
    await signInCancel({ environmentId, input: {} });
  };

  /** The view handed back to its page; the page may now move focus on. */
  const finish = () => {
    if (environmentId === null || attempt.phase !== "done") return;
    set(environmentId, { phase: "signedIn", ended: attempt.ended });
  };

  return {
    environmentId,
    canChange,
    view,
    signedIn: attempt.phase === "signedIn",
    /** Approved here since the status was read, which still asks to sign in; a switch has a role. */
    statusBehind: answered !== null && answered.account !== null && answered.role === null,
    start,
    follow,
    cancel,
    finish,
  };
}

/**
 * Opens the Stripe Checkout `start` answers with in the browser: the page once open, or what went
 * wrong. A browser blocks a tab opened after an await, so the web build opens it during the click
 * and sends it to the checkout once Console answers. The desktop opens the system browser itself.
 */
async function openCheckout(
  start: () => Promise<AtomCommandResult<LibraosGatewayCheckout, unknown>>,
  failed: (cause: unknown) => string,
): Promise<{ readonly opened: string } | { readonly error: string }> {
  const desktop = typeof window !== "undefined" && window.desktopBridge !== undefined;
  const tab = desktop ? null : window.open("", "_blank");
  if (tab !== null) tab.opener = null;
  const result = await start();
  if (result._tag === "Failure") {
    tab?.close();
    return { error: failed(squashAtomCommandFailure(result)) };
  }
  const url = result.value.url;
  if (tab !== null) tab.location.href = url;
  else if (desktop)
    await readLocalApi()
      ?.shell.openExternal(url)
      .catch(() => undefined);
  return { opened: url };
}

/**
 * Starts a Stripe Checkout for one of Console's amounts and opens it in the browser. `opened` is
 * the page once it is open; the person pays there, never in the app.
 */
export function useBuyLibraosCredits(environmentId: EnvironmentId | null) {
  const gt = useGT();
  const m = useMessages();
  const canBuy = useAtomValue(
    libraosGatewayEnvironment.checkout.permissionAtom(environmentId ?? null),
  );
  const checkout = useAtomCommand(libraosGatewayEnvironment.checkout, { reportFailure: false });
  const [state, setState] = useState<{
    readonly buying: number | null;
    readonly error: string | null;
    readonly opened: string | null;
  }>({ buying: null, error: null, opened: null });
  const failed = (cause: unknown) =>
    thrownErrorMessage(cause, m) || gt`Could not reach this environment.`;

  const buy = async (usd: number) => {
    if (environmentId === null || state.buying !== null) return;
    const start = () => checkout({ environmentId, input: { usd } });
    const pending = openCheckout(start, failed);
    setState({ buying: usd, error: null, opened: null });
    const outcome = await pending;
    setState({ buying: null, error: null, opened: null, ...outcome });
  };

  return { canBuy, buy, ...state };
}

/**
 * Changes the account's "Run tasks on" in Console. `error` is Console's refusal (a team member's
 * change is the owner's to make), shown beside the setting.
 */
export function useSetLibraosCloudRoute(environmentId: EnvironmentId | null) {
  const gt = useGT();
  const m = useMessages();
  const canChange = useAtomValue(
    libraosGatewayEnvironment.setCloudRoute.permissionAtom(environmentId ?? null),
  );
  const setCloudRoute = useAtomCommand(libraosGatewayEnvironment.setCloudRoute, {
    reportFailure: false,
  });
  const [state, setState] = useState<{
    readonly saving: boolean;
    readonly error: string | null;
  }>({ saving: false, error: null });
  const set = async (setting: LibraosCloudRouteSetting) => {
    if (environmentId === null || state.saving) return;
    setState({ saving: true, error: null });
    const result = await setCloudRoute({ environmentId, input: { setting } });
    setState({
      saving: false,
      error:
        result._tag === "Failure"
          ? thrownErrorMessage(squashAtomCommandFailure(result), m) ||
            gt`Could not reach this environment.`
          : null,
    });
  };
  return { canChange, set, ...state };
}

/**
 * Turns the account's "Use credits after the plan limit" on or off in Console. `set` resolves to
 * `unsupported` from a Console that cannot change it from the app (the owner then changes it in
 * Console), `failed` with `error` holding Console's refusal, or null when a change is under way.
 */
export function useSetLibraosPlanOverage(environmentId: EnvironmentId | null) {
  const gt = useGT();
  const m = useMessages();
  const canChange = useAtomValue(
    libraosGatewayEnvironment.setPlanOverage.permissionAtom(environmentId ?? null),
  );
  const setPlanOverage = useAtomCommand(libraosGatewayEnvironment.setPlanOverage, {
    reportFailure: false,
  });
  const [state, setState] = useState<{
    readonly saving: boolean;
    readonly error: string | null;
  }>({ saving: false, error: null });
  const set = async (on: boolean): Promise<"saved" | "unsupported" | "failed" | null> => {
    if (environmentId === null || state.saving) return null;
    setState({ saving: true, error: null });
    const result = await setPlanOverage({ environmentId, input: { on } });
    if (result._tag === "Failure") {
      setState({
        saving: false,
        error:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ||
          gt`Could not reach this environment.`,
      });
      return "failed";
    }
    setState({ saving: false, error: null });
    return "unsupported" in result.value ? "unsupported" : "saved";
  };
  return { canChange, set, ...state };
}

/**
 * Starts a Stripe Checkout for one of Console's plans and opens it in the browser. `opened` is the
 * page once it is open; the person subscribes there, never in the app.
 */
export function useSubscribeLibraosPlan(environmentId: EnvironmentId | null) {
  const gt = useGT();
  const m = useMessages();
  const canSubscribe = useAtomValue(
    libraosGatewayEnvironment.planCheckout.permissionAtom(environmentId ?? null),
  );
  const planCheckout = useAtomCommand(libraosGatewayEnvironment.planCheckout, {
    reportFailure: false,
  });
  const [state, setState] = useState<{
    readonly subscribing: string | null;
    readonly error: string | null;
    readonly opened: string | null;
  }>({ subscribing: null, error: null, opened: null });
  const failed = (cause: unknown) =>
    thrownErrorMessage(cause, m) || gt`Could not reach this environment.`;

  const subscribe = async (plan: string) => {
    if (environmentId === null || state.subscribing !== null) return;
    const start = () => planCheckout({ environmentId, input: { plan } });
    const pending = openCheckout(start, failed);
    setState({ subscribing: plan, error: null, opened: null });
    const outcome = await pending;
    setState({ subscribing: null, error: null, opened: null, ...outcome });
  };

  return { canSubscribe, subscribe, ...state };
}

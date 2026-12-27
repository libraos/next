import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { LibraosTeamAccount, LibraosTeamInviteInput } from "@t3tools/contracts/libraosTeams";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { toastManager } from "../components/ui/toast";
import { readLocalApi } from "../localApi";
import { useEnvironmentQuery } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { libraosTeamCommands, libraosTeamQueries, useLibraosGateway } from "./libraosGatewayState";

// The person's LibraOS Teams on the environment the Gateway is set up on (libraos/cloud#864). Null
// data while no key is connected, or from a Console without teams: the app then shows what it
// showed before them.

/** The environment to read teams on while a key is connected there, else null. */
function useTeamTarget(target: EnvironmentId | null | undefined) {
  const gateway = useLibraosGateway(target);
  const environmentId = gateway.environmentId;
  const live = gateway.data?.connected === true ? environmentId : null;
  return { environmentId, live };
}

/** The person's accounts, the current one marked; null before they are read or without teams. */
export function useLibraosTeamAccounts(target?: EnvironmentId | null) {
  const { environmentId, live } = useTeamTarget(target);
  const query = useEnvironmentQuery(
    live === null ? null : libraosTeamQueries.teamAccounts({ environmentId: live, input: {} }),
    useMessages(),
  );
  const accounts = query.data?.accounts ?? null;
  return {
    environmentId,
    accounts,
    current: accounts?.find((account) => account.current) ?? null,
    isPending: query.isPending,
    refresh: query.refresh,
  };
}

/** All teams' rows and totals. */
export function useLibraosTeamsSummary(target?: EnvironmentId | null) {
  const { environmentId, live } = useTeamTarget(target);
  const query = useEnvironmentQuery(
    live === null ? null : libraosTeamQueries.teamsSummary({ environmentId: live, input: {} }),
    useMessages(),
  );
  return { environmentId, ...query };
}

/** The current account's seats, people and invites, for its owner or a Viewer. */
export function useLibraosTeam(target?: EnvironmentId | null) {
  const { environmentId, live } = useTeamTarget(target);
  const query = useEnvironmentQuery(
    live === null ? null : libraosTeamQueries.team({ environmentId: live, input: {} }),
    useMessages(),
  );
  return { environmentId, ...query };
}

/** Console's code for a refused team call, or null. */
function refusalCode(result: AtomCommandResult<unknown, unknown>): string | null {
  if (result._tag !== "Failure") return null;
  const failure = squashAtomCommandFailure(result);
  return typeof failure === "object" &&
    failure !== null &&
    "code" in failure &&
    typeof failure.code === "string"
    ? failure.code
    : null;
}

/** A refused team call in the person's language; Console's own English for a code not known here. */
function useTeamRefusalText() {
  const gt = useGT();
  const m = useMessages();
  return (result: AtomCommandResult<unknown, unknown>): string => {
    switch (refusalCode(result)) {
      case "viewer_read_only":
        return gt`You're a Viewer of this team. Only its owner can make changes.`;
      case "owner_only":
        return gt`Only the team's owner can do this.`;
      case "not_in_team":
        return gt`You're no longer in that team. Choose another from your list.`;
      case "seat_needed":
        return gt`No seat is free for this. Remove someone first, or invite them as a Viewer.`;
      case "manager_no_seat":
        return gt`You manage this team, so you don't take a seat or use LibraOS models here.`;
      case "team_name_taken":
        return gt`You already manage a team with that name.`;
      case "too_many_pending":
        return gt`Three new teams are already waiting for payment. Finish paying for one first.`;
      case "invalid_name":
        return gt`Enter a name for the team.`;
      case "invalid_email":
        return gt`Enter the email address of the person to invite.`;
      case "too_many_emails":
        return gt`Invite at most 50 people at once.`;
      case "viewer_no_limit":
        return gt`A Viewer uses no models, so has no limit.`;
    }
    return result._tag === "Failure"
      ? thrownErrorMessage(squashAtomCommandFailure(result), m) ||
          gt`Could not reach this environment.`
      : "";
  };
}

/**
 * Switches the connected key to another of the person's accounts. Console makes a key for it and
 * revokes this one; the app then reads everything again and says which account is in use.
 */
export function useSwitchLibraosTeam(target?: EnvironmentId | null) {
  const gt = useGT();
  const refusal = useTeamRefusalText();
  const gateway = useLibraosGateway(target);
  const environmentId = gateway.environmentId;
  const canSwitch = useAtomValue(
    libraosTeamCommands.switchTeam.permissionAtom(environmentId ?? null),
  );
  const command = useAtomCommand(libraosTeamCommands.switchTeam, { reportFailure: false });
  const [switching, setSwitching] = useState<string | null>(null);
  const switchTo = async (
    account: Pick<LibraosTeamAccount, "accountId" | "name">,
  ): Promise<boolean> => {
    if (environmentId === null || !canSwitch || switching !== null) return false;
    setSwitching(account.accountId);
    const result = await command({ environmentId, input: { accountId: account.accountId } });
    setSwitching(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Couldn't switch to ${{ team: account.name }}`,
        description: refusal(result),
      });
      return false;
    }
    toastManager.add({
      type: "success",
      title: gt`Now using ${{ team: result.value.account.name || account.name }}`,
    });
    return true;
  };
  return { environmentId, canSwitch, switching, switchTo };
}

/** The Team's own changes, each answering null when done or the refusal's words. */
export function useLibraosTeamCommands(environmentId: EnvironmentId | null) {
  const refusal = useTeamRefusalText();
  const canChange = useAtomValue(
    libraosTeamCommands.teamSetMemberLimit.permissionAtom(environmentId ?? null),
  );
  const options = { reportFailure: false } as const;
  const invite = useAtomCommand(libraosTeamCommands.teamInvite, options);
  const revokeInvite = useAtomCommand(libraosTeamCommands.teamRevokeInvite, options);
  const removeMember = useAtomCommand(libraosTeamCommands.teamRemoveMember, options);
  const setMemberLimit = useAtomCommand(libraosTeamCommands.teamSetMemberLimit, options);
  const setBillingOnly = useAtomCommand(libraosTeamCommands.teamSetBillingOnly, options);
  const setInviteByLink = useAtomCommand(libraosTeamCommands.teamSetInviteByLink, options);
  const run = async <A>(
    call: (environmentId: EnvironmentId) => Promise<AtomCommandResult<A, unknown>>,
  ): Promise<{ readonly value: A } | { readonly error: string; readonly code: string | null }> => {
    if (environmentId === null) return { error: "", code: null };
    const result = await call(environmentId);
    return result._tag === "Failure"
      ? { error: refusal(result), code: refusalCode(result) }
      : { value: result.value };
  };
  return {
    canChange,
    invite: (input: LibraosTeamInviteInput) => run((id) => invite({ environmentId: id, input })),
    revokeInvite: (inviteId: string) =>
      run((id) => revokeInvite({ environmentId: id, input: { id: inviteId } })),
    removeMember: (personId: string) =>
      run((id) => removeMember({ environmentId: id, input: { id: personId } })),
    setMemberLimit: (personId: string, limitPercent: number | null) =>
      run((id) => setMemberLimit({ environmentId: id, input: { id: personId, limitPercent } })),
    setBillingOnly: (billingOnly: boolean, confirmExtraSeat: boolean) =>
      run((id) => setBillingOnly({ environmentId: id, input: { billingOnly, confirmExtraSeat } })),
    setInviteByLink: (inviteByLink: boolean) =>
      run((id) => setInviteByLink({ environmentId: id, input: { inviteByLink } })),
  };
}

const NEW_TEAM_REFUSALS = new Set(["team_plan_required", "owner_only"]);

/**
 * Opens a Team the person manages: Console opens it waiting for payment and answers Stripe's
 * checkout, which opens in the browser. A browser blocks a tab opened after an await, so the web
 * build opens it during the click and sends it to the checkout once Console answers.
 */
export function useNewLibraosTeam(environmentId: EnvironmentId | null) {
  const refusal = useTeamRefusalText();
  const m = useMessages();
  const canOpen = useAtomValue(libraosTeamCommands.newTeam.permissionAtom(environmentId ?? null));
  const command = useAtomCommand(libraosTeamCommands.newTeam, { reportFailure: false });
  const open = async (
    name: string,
  ): Promise<
    { readonly accountId: string; readonly name: string } | { readonly error: string }
  > => {
    if (environmentId === null) return { error: "" };
    const desktop = typeof window !== "undefined" && window.desktopBridge !== undefined;
    const tab = desktop ? null : window.open("", "_blank");
    if (tab !== null) tab.opener = null;
    const result = await command({ environmentId, input: { name } });
    if (result._tag === "Failure") {
      tab?.close();
      // Who may open a team is Console's rule (libraos/cloud#877): its refusal says why and what to do.
      const said = NEW_TEAM_REFUSALS.has(refusalCode(result) ?? "")
        ? thrownErrorMessage(squashAtomCommandFailure(result), m)
        : null;
      return { error: said || refusal(result) };
    }
    const url = result.value.checkoutUrl;
    if (tab !== null) tab.location.href = url;
    else if (desktop)
      await readLocalApi()
        ?.shell.openExternal(url)
        .catch(() => undefined);
    return { accountId: result.value.accountId, name: result.value.name || name };
  };
  return { canOpen, open };
}

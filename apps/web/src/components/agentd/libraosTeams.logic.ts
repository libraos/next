import type {
  LibraosTeam,
  LibraosTeamAccount,
  LibraosTeamGroup,
  LibraosTeamInviteRole,
  LibraosTeamSentInvite,
  LibraosTeamSummaryRow,
  LibraosTeamsSummary,
} from "@t3tools/contracts/libraosTeams";
import { msg, part, plural } from "gt-react";

import { m, type MessageResolver } from "../../i18n/messages";

/** The switcher and All teams show their search (All teams its sort too) from this many on. */
export const TEAM_SEARCH_FROM = 6;

const GROUP_ORDER: ReadonlyArray<LibraosTeamGroup> = ["own", "managed", "member", "viewer"];

/** The switcher's groups, in Console's order (own account, managed, seat, viewed), each by name. */
export function groupTeamAccounts<A extends Pick<LibraosTeamAccount, "group" | "name">>(
  accounts: ReadonlyArray<A>,
): ReadonlyArray<{ readonly group: LibraosTeamGroup; readonly accounts: ReadonlyArray<A> }> {
  return GROUP_ORDER.flatMap((group) => {
    const inGroup = accounts
      .filter((account) => account.group === group)
      .toSorted((a, b) => a.name.localeCompare(b.name));
    return inGroup.length === 0 ? [] : [{ group, accounts: inGroup }];
  });
}

/** Accounts whose name has `query` in it, case and accents aside. */
export function filterTeamAccounts<A extends Pick<LibraosTeamAccount, "name">>(
  accounts: ReadonlyArray<A>,
  query: string,
): ReadonlyArray<A> {
  const wanted = fold(query.trim());
  return wanted === ""
    ? accounts
    : accounts.filter((account) => fold(account.name).includes(wanted));
}

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase();

/** Someone with more than their own account: the account button names the Team and the role. */
export const hasTeams = (accounts: ReadonlyArray<LibraosTeamAccount> | null): boolean =>
  accounts !== null &&
  (accounts.length >= 2 || accounts.some((account) => account.group !== "own"));

/**
 * All teams, in the menu and Settings → Teams: with two or more teams, or a team the person owns or
 * views. A Member's only team has nothing in it for them to see.
 */
export function showsAllTeams(accounts: ReadonlyArray<LibraosTeamAccount> | null): boolean {
  if (accounts === null || !hasTeams(accounts)) return false;
  return accounts.length >= 2 || accounts.some((account) => account.role !== "member");
}

/** A Member sees no team's money: All teams shows no spend on the row of their seat. */
export const showsTeamSpend = (row: Pick<LibraosTeamSummaryRow, "role">): boolean =>
  row.role !== "member";

/**
 * Whether the person may open a new team: Console's `can_open_team` on All teams (libraos/cloud#877),
 * else its rule read from the account in use: their own, as its owner, on Team and paid up. The app
 * names a Team account on Enterprise so (cloud#903), and Enterprise keeps Team's features.
 */
export function canOpenTeam(
  current: Pick<LibraosTeamAccount, "group" | "role" | "plan" | "status"> | null,
  summary: Pick<LibraosTeamsSummary, "canOpenTeam"> | null | undefined,
): boolean {
  if (summary?.canOpenTeam !== undefined) return summary.canOpenTeam;
  return (
    current !== null &&
    current.group === "own" &&
    current.role === "owner" &&
    /\b(teams?|enterprise)\b/i.test(current.plan) &&
    current.status !== "payment_failed"
  );
}

/** Owners and managers change a Team; Members and Viewers don't. */
export const managesTeam = (account: Pick<LibraosTeamAccount, "role"> | null): boolean =>
  account?.role === "owner";

/**
 * The person's own account and not on Team: Console's rule (a Team or Enterprise plan, or anyone
 * in it, makes a Team) read from the account and GET /v1/team.
 */
export const isPersonalAccount = (
  account: Pick<LibraosTeamAccount, "group" | "role" | "plan">,
  team: Pick<LibraosTeam, "people" | "invites">,
): boolean =>
  account.group === "own" &&
  account.role === "owner" &&
  !/\b(teams?|enterprise)\b/i.test(account.plan) &&
  team.people.every((person) => person.role === "owner") &&
  team.invites.length === 0;

export type TeamSort = "attention" | "name" | "spend";

/**
 * All teams' rows, those whose name has `query`, in `sort`'s order: needing attention first then by
 * name (Console's order), by name, or by this month's spend, highest first.
 */
export function sortTeamRows(
  rows: ReadonlyArray<LibraosTeamSummaryRow>,
  sort: TeamSort,
  query: string,
): ReadonlyArray<LibraosTeamSummaryRow> {
  const byName = (a: LibraosTeamSummaryRow, b: LibraosTeamSummaryRow) =>
    a.name.localeCompare(b.name);
  return filterTeamAccounts(rows, query).toSorted((a, b) => {
    if (sort === "spend") return (b.spendUsd ?? -1) - (a.spendUsd ?? -1) || byName(a, b);
    if (sort === "attention" && a.needsAttention !== b.needsAttention) {
      return a.needsAttention ? -1 : 1;
    }
    return byName(a, b);
  });
}

/** The weekly bar's colour: amber from 80%, red once used up. */
export function weeklyUsageTone(percent: number): "ok" | "warning" | "used" {
  if (percent >= 100) return "used";
  if (percent >= 80) return "warning";
  return "ok";
}

/** The email addresses typed into Invite, one per comma, space or line, each once. */
export function parseInviteEmails(text: string): ReadonlyArray<string> {
  const seen = new Set<string>();
  return text
    .split(/[\s,;]+/)
    .map((email) => email.trim().toLowerCase())
    .filter((email) => {
      if (email === "" || seen.has(email)) return false;
      seen.add(email);
      return true;
    });
}

export const looksLikeEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

/** Invite's send button for `addresses` typed: singular until there are two. */
export function inviteButtonLabel(
  role: LibraosTeamInviteRole,
  addresses: number,
  byLink: boolean,
  resolve: MessageResolver = m,
): string {
  const count = Math.max(addresses, 1);
  if (byLink) {
    return resolve(
      msg`${plural({ count }, { "=1": "Generate invite link", other: part`Generate ${{ count }} invite links` })}`,
    );
  }
  return role === "viewer"
    ? resolve(
        msg`${plural({ count }, { "=1": "Invite as Viewer", other: part`Invite ${{ count }} as Viewers` })}`,
      )
    : resolve(
        msg`${plural({ count }, { "=1": "Invite as Member", other: part`Invite ${{ count }} as Members` })}`,
      );
}

/** Copy all in the links view: one "email<TAB>link" line for each invite that has its link. */
export function inviteLinksText(
  invites: ReadonlyArray<Pick<LibraosTeamSentInvite, "email" | "inviteUrl">>,
): string {
  return invites
    .flatMap((invite) =>
      invite.inviteUrl === null ? [] : [`${invite.email}\t${invite.inviteUrl}`],
    )
    .join("\n");
}

/** Who to welcome to All teams on their first sign-in with 2+ Teams: once per email, per browser. */
const ALL_TEAMS_SHOWN_KEY = "libraos.allTeamsShown";

export function allTeamsShownTo(email: string): boolean {
  try {
    const shown: unknown = JSON.parse(localStorage.getItem(ALL_TEAMS_SHOWN_KEY) ?? "[]");
    return Array.isArray(shown) && shown.includes(email.toLowerCase());
  } catch {
    return false;
  }
}

export function rememberAllTeamsShown(email: string): void {
  try {
    const shown: unknown = JSON.parse(localStorage.getItem(ALL_TEAMS_SHOWN_KEY) ?? "[]");
    const list = Array.isArray(shown) ? shown.filter((entry) => typeof entry === "string") : [];
    localStorage.setItem(
      ALL_TEAMS_SHOWN_KEY,
      JSON.stringify([...new Set([...list, email.toLowerCase()])].slice(-20)),
    );
  } catch {
    // Storage off: the page opens again on the next sign-in, which is harmless.
  }
}

/** Settings → Teams' search: `view` all teams or the current one, `invite` Invite, `new` New team. */
export interface TeamsSearch {
  readonly view?: "all" | "team";
  readonly invite?: true;
  readonly new?: true;
}

const isOn = (value: unknown) => value === true || value === 1 || value === "1" || value === "true";

export function validateTeamsSearch(search: Record<string, unknown>): TeamsSearch {
  return {
    ...(search.view === "all" || search.view === "team" ? { view: search.view } : {}),
    ...(isOn(search.invite) ? { invite: true as const } : {}),
    ...(isOn(search.new) ? { new: true as const } : {}),
  };
}

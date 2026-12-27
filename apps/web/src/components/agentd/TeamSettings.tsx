import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  libraosMemberCredits,
  type LibraosTeamMemberUsage,
} from "@t3tools/contracts/libraosGateway";
import type { LibraosTeamAccount } from "@t3tools/contracts/libraosTeams";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT, useLocale } from "gt-react";

import {
  useGatewayEnvironment,
  useLibraosCredits,
  useLibraosTeamUsage,
} from "../../lib/libraosGatewayState";
import { useLibraosTeamAccounts, useLibraosTeamsSummary } from "../../lib/libraosTeamsState";
import { cn } from "../../lib/utils";
import { SettingsPageContainer, SettingsSection } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { ExternalLink } from "./LibraosCredits";
import { libraosConsoleUrl } from "./libraosConsole";
import { LibraosAccountNeeded } from "./LibraosSignIn";
import { canOpenTeam, hasTeams, showsAllTeams, type TeamsSearch } from "./libraosTeams.logic";
import { NewTeamDialog } from "./NewTeamDialog";
import { TeamsAllTeams } from "./TeamsAllTeams";
import { TeamsTeamView } from "./TeamsTeamView";
import { useMissingUsageScopeLine } from "./useMissingUsageScopeLine";

/**
 * Settings → Teams. With Console's teams: All teams (the first view with two or more), the current
 * Team, and New team. From a Console without them, the Team plan's use by member as before.
 */
export function TeamSettings(search: TeamsSearch) {
  const environmentId = useGatewayEnvironment(undefined);
  const credits = useLibraosCredits(environmentId);
  const teams = useLibraosTeamAccounts(environmentId);
  // Not the earlier page while Console is asked: it would flash before the Teams.
  if (credits.connected && teams.accounts === null && teams.isPending) return null;
  if (!credits.connected || teams.accounts === null || teams.current === null) {
    return <TeamUsageSettings />;
  }
  return (
    <TeamsPage
      environmentId={environmentId}
      accounts={teams.accounts}
      current={teams.current}
      search={search}
    />
  );
}

function TeamsPage({
  environmentId,
  accounts,
  current,
  search,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly accounts: ReadonlyArray<LibraosTeamAccount>;
  readonly current: LibraosTeamAccount;
  readonly search: TeamsSearch;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const summary = useLibraosTeamsSummary(environmentId);
  const several = accounts.length >= 2 && hasTeams(accounts);
  const allTeams = showsAllTeams(accounts);
  const canOpen = canOpenTeam(current, summary.data);
  // New team asked for by someone who may not open one opens nothing: the team view instead.
  const view =
    !allTeams || (search.new === true && !canOpen)
      ? ("team" as const)
      : (search.view ?? (several && search.invite !== true ? ("all" as const) : ("team" as const)));
  const go = (next: TeamsSearch) =>
    void navigate({ to: "/settings/team", search: next, replace: true });
  const seatsIncluded =
    summary.data?.rows.find((row) => row.seatsIncluded !== null)?.seatsIncluded ?? null;
  return (
    <SettingsPageContainer width="wide">
      {allTeams ? (
        <div role="tablist" aria-label={gt`Teams`} className="flex items-center gap-1">
          <Button
            role="tab"
            aria-selected={view === "all"}
            size="sm"
            variant={view === "all" ? "secondary" : "ghost"}
            onClick={() => go({ view: "all" })}
          >
            {gt`All teams`}
          </Button>
          <Button
            role="tab"
            aria-selected={view === "team"}
            size="sm"
            variant={view === "team" ? "secondary" : "ghost"}
            onClick={() => go({ view: "team" })}
          >
            {current.name}
          </Button>
        </div>
      ) : null}
      {view === "all" ? (
        <TeamsAllTeams
          environmentId={environmentId}
          canOpenTeam={canOpen}
          onOpenTeam={() => go({ view: "team" })}
          onNewTeam={() => go({ view: "all", new: true })}
        />
      ) : (
        <TeamsTeamView
          environmentId={environmentId}
          account={current}
          inviteOpen={search.invite === true}
          onInviteOpenChange={(open) =>
            go(open ? { view: "team", invite: true } : { view: "team" })
          }
        />
      )}
      {canOpen ? (
        <NewTeamDialog
          environmentId={environmentId}
          open={search.new === true}
          seatsIncluded={seatsIncluded}
          onOpenChange={(open) => go(open ? { ...search, new: true } : { view })}
          onReady={() => go({ view: "team", invite: true })}
        />
      ) : null}
    </SettingsPageContainer>
  );
}

/**
 * The Team plan's use by member, for its owner, from a Console without teams. A member sees only
 * their own limit, on Usage: the team's use is the owner's.
 */
function TeamUsageSettings() {
  const gt = useGT();
  const environmentId = useGatewayEnvironment(undefined);
  const credits = useLibraosCredits(environmentId);
  const team = useLibraosTeamUsage(environmentId);
  const members = team.data?.members ?? [];
  const missingScope = useMissingUsageScopeLine();

  const note = (text: React.ReactNode) => (
    <SettingsSection id="team-usage" title={gt`Team`}>
      <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4">{text}</p>
    </SettingsSection>
  );

  return (
    <SettingsPageContainer>
      {!credits.connected ? (
        <LibraosAccountNeeded
          environmentId={environmentId}
          reason={<T>Your team and each person’s use are read from your LibraOS account.</T>}
        />
      ) : credits.missingScope || team.missingScope ? (
        note(missingScope)
      ) : libraosMemberCredits(credits.data) !== null ? (
        note(
          <T>
            Only your team’s owner sees each person’s use. Your own limit is on{" "}
            <Link className="underline" to="/usage">
              Usage
            </Link>
            .
          </T>,
        )
      ) : team.data === undefined && team.error === null ? null : team.error !== null ? (
        note(team.error)
      ) : members.length === 0 ? (
        note(<T>Each person’s use of the plan shows here when your account runs a Team plan.</T>)
      ) : (
        <SettingsSection
          id="team-usage"
          title={gt`Use by member`}
          description={<T>Shares of your team’s monthly allowance.</T>}
        >
          <ul className="divide-y divide-border">
            {members.map((member) => (
              <MemberRow key={member.email} member={member} />
            ))}
          </ul>
        </SettingsSection>
      )}
      {members.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          {team.data?.resetsAt ? <Resets at={team.data.resetsAt} /> : null}
          <ExternalLink
            href={libraosConsoleUrl("/team")}
          >{gt`Change limits in Console`}</ExternalLink>
        </p>
      ) : null}
    </SettingsPageContainer>
  );
}

function Resets({ at }: { readonly at: string }) {
  const gt = useGT();
  const locale = useLocale();
  const date = new Date(at).toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  return <>{gt`Use resets ${{ date }}.`} </>;
}

function MemberRow({ member }: { readonly member: LibraosTeamMemberUsage }) {
  const gt = useGT();
  const locale = useLocale();
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  const share = (value: number) => percent.format(Math.min(value, 100) / 100);
  const limited = member.limitPercent !== null && member.limitUsedPercent !== null;
  const meter = limited ? (member.limitUsedPercent ?? 0) : member.usedPercent;
  const reached = limited && (member.limitUsedPercent ?? 0) >= 100;
  return (
    <li className="space-y-1.5 px-3 py-3 sm:px-4">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate text-foreground">
          {member.email}
          {member.owner ? (
            <span className="ms-2 text-xs text-muted-foreground">{gt`Owner`}</span>
          ) : null}
        </span>
        <span className="shrink-0 tabular-nums text-foreground">
          {gt`Used ${{ used: share(member.usedPercent) }} of the team allowance`}
        </span>
      </div>
      <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className={cn("h-full rounded-full", reached ? "bg-warning" : "bg-primary")}
          style={{ width: `${Math.min(meter, 100)}%` }}
        />
      </div>
      <p
        className={cn(
          "text-xs tabular-nums",
          reached ? "text-warning-foreground" : "text-muted-foreground",
        )}
      >
        {!limited
          ? gt`No limit`
          : member.limitDefault
            ? gt`Team default limit: ${{ limit: share(member.limitPercent ?? 0) }} of the allowance (${{ taken: share(member.limitUsedPercent ?? 0) }} of it used)`
            : gt`Limit: ${{ limit: share(member.limitPercent ?? 0) }} of the allowance (${{ taken: share(member.limitUsedPercent ?? 0) }} of it used)`}
        {member.reservedPercent === null
          ? null
          : ` · ${gt`${{ reserved: share(member.reservedPercent) }} reserved by running jobs`}`}
      </p>
    </li>
  );
}

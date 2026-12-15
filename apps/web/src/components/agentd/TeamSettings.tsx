import { libraosMemberCredits, type LibraosTeamMemberUsage } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useLocale } from "gt-react";

import {
  useGatewayEnvironment,
  useLibraosCredits,
  useLibraosTeamUsage,
} from "../../lib/libraosGatewayState";
import { cn } from "../../lib/utils";
import { SettingsPageContainer, SettingsSection } from "../settings/settingsLayout";
import { ExternalLink } from "./LibraosCredits";
import { libraosConsoleUrl } from "./libraosConsole";
import { LibraosAccountNeeded } from "./LibraosSignIn";

/**
 * Settings → Team: for the Team plan's owner, how much of the monthly allowance each person used
 * and their limit. A member sees only their own limit, on Usage: the team's use is the owner's.
 */
export function TeamSettings() {
  const gt = useGT();
  const environmentId = useGatewayEnvironment(undefined);
  const credits = useLibraosCredits(environmentId);
  const team = useLibraosTeamUsage(environmentId);
  const members = team.data?.members ?? [];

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
          {limited
            ? gt`${{ taken: share(member.limitUsedPercent ?? 0) }} of their limit`
            : gt`${{ used: share(member.usedPercent) }} of the allowance`}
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
            ? gt`Team default limit of ${{ limit: share(member.limitPercent ?? 0) }} · ${{ used: share(member.usedPercent) }} of the allowance`
            : gt`Limit of ${{ limit: share(member.limitPercent ?? 0) }} · ${{ used: share(member.usedPercent) }} of the allowance`}
        {member.reservedPercent === null
          ? null
          : ` · ${gt`${{ reserved: share(member.reservedPercent) }} reserved by running jobs`}`}
      </p>
    </li>
  );
}

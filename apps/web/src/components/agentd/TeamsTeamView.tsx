import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { LibraosTeamMemberUsage } from "@t3tools/contracts/libraosGateway";
import type {
  LibraosTeam,
  LibraosTeamAccount,
  LibraosTeamPerson,
} from "@t3tools/contracts/libraosTeams";
import { Link } from "@tanstack/react-router";
import { part, plural, T, useGT, useLocale } from "gt-react";
import { EyeIcon, UserPlusIcon } from "lucide-react";
import { useState } from "react";

import { useLibraosTeamUsage } from "../../lib/libraosGatewayState";
import { useLibraosTeam, useLibraosTeamCommands } from "../../lib/libraosTeamsState";
import { cn } from "../../lib/utils";
import { SettingsSection } from "../settings/settingsLayout";
import { Alert, AlertDescription } from "../ui/alert";
import { Badge } from "../ui/badge";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import { ExternalLinkButton } from "./GitHubAppInstall";
import { libraosConsoleUrl } from "./libraosConsole";
import { formatCreditsUsd } from "./libraosCredits.logic";
import { isPersonalAccount, managesTeam } from "./libraosTeams.logic";
import { TeamInviteDialog } from "./TeamInviteDialog";
import { InviteByLinkSetting } from "./TeamInviteLinks";
import { useLibraosTeamWords } from "./useLibraosTeamWords";

/**
 * One Team as its owner, manager or Viewer sees it: seats, people with their use and limits,
 * invites, and the owner's own seat. A Viewer sees it all and no control: one line says why. The
 * person's own account not on Team has none of it: Upgrade to Team instead.
 */
export function TeamsTeamView({
  environmentId,
  account,
  inviteOpen,
  onInviteOpenChange,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly account: LibraosTeamAccount;
  readonly inviteOpen: boolean;
  readonly onInviteOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  const words = useLibraosTeamWords();
  const team = useLibraosTeam(environmentId);
  const usage = useLibraosTeamUsage(environmentId);
  const owner = managesTeam(account);
  const viewer = account.role === "viewer";
  const role = words.role(account);

  const header = (
    <h2 className="font-semibold text-base text-foreground" data-testid="team-heading">
      {gt`${{ team: account.name }} · Your role: ${{ role }}`}
    </h2>
  );
  if (account.role === "member") {
    return (
      <section className="space-y-3">
        {header}
        <p className="text-sm text-muted-foreground">
          <T>
            Only your team’s owner sees each person’s use. Your own limit is on{" "}
            <Link className="underline" to="/usage">
              Usage
            </Link>
            .
          </T>
        </p>
      </section>
    );
  }
  const data = team.data;
  if (data === null || data === undefined) {
    return (
      <section className="space-y-3">
        {header}
        {team.error === null ? null : <p className="text-sm text-muted-foreground">{team.error}</p>}
      </section>
    );
  }
  if (isPersonalAccount(account, data)) {
    return (
      <section className="space-y-4">
        {header}
        <NotOnTeamCard />
      </section>
    );
  }
  return (
    <section className="space-y-4">
      {header}
      {viewer ? (
        <Alert variant="info" data-testid="viewer-banner">
          <EyeIcon />
          <AlertDescription>
            {gt`You can see this team's usage. Only its owner can make changes.`}
          </AlertDescription>
        </Alert>
      ) : null}
      <SeatsCard team={data} owner={owner} onInvite={() => onInviteOpenChange(true)} />
      {/* A Console without the setting (before libraos/cloud#886) has nothing to show here. */}
      {owner && data.inviteByLink !== undefined ? (
        <InviteByLinkSetting environmentId={environmentId} saved={data.inviteByLink} />
      ) : null}
      {owner ? <YourSeatCard environmentId={environmentId} account={account} team={data} /> : null}
      <PeopleList
        environmentId={environmentId}
        team={data}
        owner={owner}
        usage={usage.data?.members ?? []}
      />
      {owner ? (
        <TeamInviteDialog
          environmentId={environmentId}
          team={account.name}
          byLink={data.inviteByLink === true}
          open={inviteOpen}
          onOpenChange={onInviteOpenChange}
        />
      ) : null}
    </section>
  );
}

function NotOnTeamCard() {
  const gt = useGT();
  return (
    <div className="space-y-2 rounded-lg border px-3 py-2.5 text-sm" data-testid="not-on-team">
      <p className="font-medium text-foreground">{gt`Your account is not on Team.`}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="min-w-0 flex-1 text-muted-foreground">
          {gt`This account becomes the team: you take a seat and use LibraOS models with the people you invite.`}
        </p>
        <ExternalLinkButton
          href={libraosConsoleUrl("/team")}
        >{gt`Upgrade to Team`}</ExternalLinkButton>
      </div>
    </div>
  );
}

function SeatsCard({
  team,
  owner,
  onInvite,
}: {
  readonly team: LibraosTeam;
  readonly owner: boolean;
  readonly onInvite: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { used, included, extra, extraSeatUsd } = team.seats;
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2.5 text-sm"
      data-testid="team-seats"
    >
      <span className="font-medium text-foreground tabular-nums">
        {included === null
          ? gt`${plural({ used }, { one: part`${{ used }} seat used`, other: part`${{ used }} seats used` })}`
          : gt`${{ used }} of ${{ included }} seats used`}
      </span>
      {extra > 0 && extraSeatUsd !== null ? (
        <span className="text-muted-foreground">
          {gt`${{ extra }} extra at ${{ price: formatCreditsUsd(extraSeatUsd, locale) }}/month each`}
        </span>
      ) : null}
      {owner ? (
        <Button className="ms-auto" size="sm" onClick={onInvite}>
          <UserPlusIcon />
          {gt`Invite people`}
        </Button>
      ) : null}
    </div>
  );
}

type SeatStep = "idle" | "give" | "take-extra";

function YourSeatCard({
  environmentId,
  account,
  team,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly account: LibraosTeamAccount;
  readonly team: LibraosTeam;
}) {
  const gt = useGT();
  const locale = useLocale();
  const commands = useLibraosTeamCommands(environmentId);
  const [step, setStep] = useState<SeatStep>("idle");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { used, included, extraSeatUsd, ownerTakesSeat } = team.seats;

  const set = async (billingOnly: boolean, confirmExtraSeat: boolean) => {
    setBusy(true);
    setError(null);
    const answer = await commands.setBillingOnly(billingOnly, confirmExtraSeat);
    setBusy(false);
    if ("error" in answer) {
      if (answer.code === "seat_needed" && !billingOnly && !confirmExtraSeat) {
        setStep("take-extra");
        return;
      }
      setStep("idle");
      setError(answer.error);
      return;
    }
    setStep("idle");
    toastManager.add({
      type: "success",
      title: billingOnly
        ? gt`You gave your seat to ${{ team: account.name }}`
        : gt`You have a seat in ${{ team: account.name }} again`,
    });
  };

  let line: string;
  let action: React.ReactNode = null;
  if (account.group === "managed") {
    line = gt`You manage ${{ team: account.name }}, so you don't take a seat or use LibraOS models here.`;
  } else if (ownerTakesSeat) {
    line =
      included === null
        ? gt`You use 1 seat. Not using LibraOS models yourself? Give your seat to your team.`
        : gt`You use 1 of ${{ included }} seats. Not using LibraOS models yourself? Give your seat to your team.`;
    action = (
      <Button size="sm" variant="outline" disabled={busy} onClick={() => setStep("give")}>
        {gt`Give my seat`}
      </Button>
    );
  } else {
    line = gt`You don't use a seat in ${{ team: account.name }}, and don't use LibraOS models here.`;
    action = (
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void set(false, false)}>
        {gt`Take a seat again`}
      </Button>
    );
  }
  const extraPrice = extraSeatUsd === null ? null : formatCreditsUsd(extraSeatUsd, locale);
  return (
    <div className="space-y-1 rounded-lg border px-3 py-2.5 text-sm" data-testid="your-seat">
      <p className="font-medium text-foreground">{gt`Your seat`}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="min-w-0 flex-1 text-muted-foreground">{line}</p>
        {action}
      </div>
      {error === null ? null : (
        <p role="alert" className="text-destructive-foreground text-xs">
          {error}
        </p>
      )}
      <AlertDialog open={step !== "idle"} onOpenChange={(open) => (open ? null : setStep("idle"))}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {step === "give" ? gt`Give your seat to your team?` : gt`Take a seat again?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {step === "give"
                ? gt`You stop using LibraOS models with ${{ team: account.name }}, and your seat is free for someone else (${{ used }} seats in use now). You still manage the team and its bill. You can take a seat again later.`
                : extraPrice === null
                  ? gt`All included seats are in use, so taking a seat adds an extra seat to the bill.`
                  : gt`All included seats are in use, so taking a seat adds an extra seat: ${{ price: extraPrice }}/month, prorated from today.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>{gt`Cancel`}</AlertDialogClose>
            <Button
              disabled={busy}
              onClick={() => void (step === "give" ? set(true, false) : set(false, true))}
            >
              {step === "give" ? gt`Give my seat` : gt`Take a seat and add it`}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}

function PeopleList({
  environmentId,
  team,
  owner,
  usage,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly team: LibraosTeam;
  readonly owner: boolean;
  readonly usage: ReadonlyArray<LibraosTeamMemberUsage>;
}) {
  const gt = useGT();
  const words = useLibraosTeamWords();
  const commands = useLibraosTeamCommands(environmentId);
  const [removing, setRemoving] = useState<LibraosTeamPerson | null>(null);
  const [error, setError] = useState<string | null>(null);
  const remove = async (person: LibraosTeamPerson) => {
    setRemoving(null);
    const answer = await commands.removeMember(person.id);
    setError("error" in answer ? answer.error : null);
  };
  const revoke = async (id: string) => {
    const answer = await commands.revokeInvite(id);
    setError("error" in answer ? answer.error : null);
  };
  return (
    <SettingsSection id="team-usage" title={gt`People`}>
      <ul className="divide-y divide-border" data-testid="team-people">
        {team.people.map((person) => (
          <PersonRow
            key={person.id}
            environmentId={environmentId}
            person={person}
            role={words.roleOf(person.role, person.billingOnly)}
            usage={usage.find((member) => member.email === person.email) ?? null}
            owner={owner}
            onRemove={() => setRemoving(person)}
          />
        ))}
        {team.invites.map((invite) => (
          <li
            key={invite.id}
            className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm sm:px-4"
          >
            <span className="min-w-0 truncate text-muted-foreground">
              {invite.email}
              <span className="ms-2 text-xs">
                {gt`Invited as ${{ role: words.roleOf(invite.role) }}`}
              </span>
              {owner && invite.byLink ? (
                <Badge
                  className="ms-2"
                  variant="outline"
                  size="sm"
                  title={gt`Sent as a link, not by email. To replace a lost link, invite this address again: the old link stops working.`}
                >
                  {gt({ context: "marks an invite sent as a link instead of by email" })`Link`}
                </Badge>
              ) : null}
            </span>
            {owner ? (
              <Button size="xs" variant="ghost" onClick={() => void revoke(invite.id)}>
                {gt`Revoke`}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {error === null ? null : (
        <p role="alert" className="px-3 pb-3 text-destructive-foreground text-xs sm:px-4">
          {error}
        </p>
      )}
      <AlertDialog
        open={removing !== null}
        onOpenChange={(open) => (open ? null : setRemoving(null))}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {gt`Remove ${{ email: removing?.email ?? "" }} from the team?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {gt`Their keys stop working here. You can invite them again later.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>{gt`Cancel`}</AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => (removing === null ? null : void remove(removing))}
            >
              {gt`Remove`}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </SettingsSection>
  );
}

function PersonRow({
  environmentId,
  person,
  role,
  usage,
  owner,
  onRemove,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly person: LibraosTeamPerson;
  readonly role: string;
  readonly usage: LibraosTeamMemberUsage | null;
  readonly owner: boolean;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const commands = useLibraosTeamCommands(environmentId);
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  const share = (value: number) => percent.format(Math.min(value, 100) / 100);
  const usesModels = person.role !== "viewer" && !person.billingOnly;
  const used = usage?.usedPercent ?? person.usedPercent;
  const limit = person.limitPercent ?? usage?.limitPercent ?? null;
  const limitUsed = usage?.limitUsedPercent ?? null;
  const meter = limit !== null && limitUsed !== null ? limitUsed : (used ?? 0);
  const reached = limit !== null && limitUsed !== null && limitUsed >= 100;

  const save = async () => {
    if (editing === null) return;
    const value = editing.trim() === "" ? null : Number(editing);
    if (value !== null && (!Number.isInteger(value) || value < 1 || value > 100)) {
      setError(gt`Enter a whole number from 1 to 100, or leave it empty for no limit.`);
      return;
    }
    setSaving(true);
    const answer = await commands.setMemberLimit(person.id, value);
    setSaving(false);
    if ("error" in answer) {
      setError(answer.error);
      return;
    }
    setError(null);
    setEditing(null);
  };

  return (
    <li className="space-y-1.5 px-3 py-3 sm:px-4" data-testid="team-person">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate text-foreground">
          {person.email}
          <span className="ms-2 text-xs text-muted-foreground">{role}</span>
        </span>
        <span className="shrink-0 tabular-nums text-foreground">
          {person.spendUsd === null
            ? null
            : gt`${{ spend: formatCreditsUsd(person.spendUsd, locale) }} Cloud Workers this month`}
          {usesModels && used !== null ? (
            <span className="ms-2 text-muted-foreground">
              {gt`Used ${{ used: share(used) }} of the team allowance`}
            </span>
          ) : null}
        </span>
      </div>
      {usesModels ? (
        <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className={cn("h-full rounded-full", reached ? "bg-warning" : "bg-primary")}
            style={{ width: `${Math.min(meter, 100)}%` }}
          />
        </div>
      ) : null}
      {usesModels ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {editing === null ? (
            <>
              <span
                className={cn(
                  "tabular-nums",
                  reached ? "text-warning-foreground" : "text-muted-foreground",
                )}
              >
                {limit === null
                  ? gt`No limit`
                  : person.limitDefault
                    ? limitUsed === null
                      ? gt`Team default limit: ${{ limit: share(limit) }} of the allowance`
                      : gt`Team default limit: ${{ limit: share(limit) }} of the allowance (${{ taken: share(limitUsed) }} of it used)`
                    : limitUsed === null
                      ? gt`Limit: ${{ limit: share(limit) }} of the allowance`
                      : gt`Limit: ${{ limit: share(limit) }} of the allowance (${{ taken: share(limitUsed) }} of it used)`}
                {usage?.reservedPercent == null
                  ? null
                  : ` · ${gt`${{ reserved: share(usage.reservedPercent) }} reserved by running jobs`}`}
              </span>
              {owner ? (
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label={gt`Change the limit of ${{ email: person.email }}`}
                  onClick={() => setEditing(limit === null ? "" : String(limit))}
                >
                  {gt`Change limit`}
                </Button>
              ) : null}
            </>
          ) : (
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <label className="flex items-center gap-1.5">
                <span className="text-muted-foreground">{gt`Limit (% of the allowance)`}</span>
                <Input
                  aria-label={gt`Limit of ${{ email: person.email }}, in percent`}
                  autoFocus
                  className="w-16"
                  inputMode="numeric"
                  placeholder={gt({ context: "no usage limit" })`None`}
                  size="sm"
                  value={editing}
                  onChange={(event) => setEditing(event.currentTarget.value)}
                />
              </label>
              <Button size="xs" type="submit" disabled={saving}>
                {gt`Save`}
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  setEditing(null);
                  setError(null);
                }}
              >
                {gt`Cancel`}
              </Button>
            </form>
          )}
        </div>
      ) : null}
      {owner && person.id !== "owner" ? (
        <div className="flex justify-end">
          <Button size="xs" variant="ghost" onClick={onRemove}>
            {gt`Remove`}
          </Button>
        </div>
      ) : null}
      {error === null ? null : (
        <p role="alert" className="text-destructive-foreground text-xs">
          {error}
        </p>
      )}
    </li>
  );
}

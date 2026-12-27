import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  LibraosTeamInviteEffect,
  LibraosTeamInviteRole,
  LibraosTeamSentInvite,
} from "@t3tools/contracts/libraosTeams";
import { plural, part, useGT, useLocale, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";

import { useLibraosTeamCommands } from "../../lib/libraosTeamsState";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { formatCreditsUsd } from "./libraosCredits.logic";
import { inviteButtonLabel, looksLikeEmail, parseInviteEmails } from "./libraosTeams.logic";
import { TeamInviteLinks } from "./TeamInviteLinks";

/**
 * Invite: several addresses at once, as Members (use models, take a seat) or Viewers (see use and
 * billing, change nothing, take no seat). Console prices the invite before it is sent, and an extra
 * seat is only bought with the button that names its price. With "Generate invite links"
 * on, nobody is emailed: the dialog then shows the new invites' links, once.
 */
export function TeamInviteDialog({
  environmentId,
  team,
  byLink,
  open,
  onOpenChange,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly team: string;
  /** The Team's "Generate invite links", as Console last read it. */
  readonly byLink: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const commands = useLibraosTeamCommands(environmentId);
  const [text, setText] = useState("");
  const [role, setRole] = useState<LibraosTeamInviteRole>("member");
  const [effect, setEffect] = useState<LibraosTeamInviteEffect | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [links, setLinks] = useState<ReadonlyArray<LibraosTeamSentInvite> | null>(null);
  const emails = parseInviteEmails(text);
  const invalid = emails.filter((email) => !looksLikeEmail(email));
  const seats = Math.max(emails.length, 1);
  const usd = (amount: number) => formatCreditsUsd(amount, locale);

  const priceInvite = useEffectEvent((count: number) =>
    commands.invite({
      emails: emails.slice(0, Math.min(count, 50)),
      role: "member",
      dryRun: true,
      confirmExtraSeat: false,
    }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Console prices the invite (a dry run) for the seats it would take; the price follows the number of addresses
  useEffect(() => {
    if (!open || environmentId === null) return;
    let stale = false;
    void priceInvite(seats).then((answer) => {
      if (!stale && "value" in answer) setEffect(answer.value.effect);
    });
    return () => {
      stale = true;
    };
  }, [open, environmentId, seats]);

  const close = () => {
    setText("");
    setRole("member");
    setError(null);
    setLinks(null);
    onOpenChange(false);
  };
  // Addresses Console refused wait in the form, as after an emailed invite; the links are dropped.
  const doneWithLinks = () => (text === "" ? close() : setLinks(null));

  const memberLine =
    effect !== null && effect.seatsLeft !== null && effect.seatsIncluded !== null
      ? gt`Uses models. Takes a seat (${{ left: effect.seatsLeft }} of ${{ included: effect.seatsIncluded }} left).`
      : gt`Uses models. Takes a seat.`;
  const viewerLine = gt`Sees usage and billing. Can't change anything. Free, no seat.`;
  const memberEffect = role === "member" ? effect : null;
  const extra = memberEffect?.extraSeats ?? 0;
  const price = memberEffect?.monthlyChangeUsd ?? 0;
  const effectLine =
    role === "viewer"
      ? gt`Viewers take no seat, so nothing changes on the bill.`
      : extra > 0
        ? gt`${plural({ extra }, { one: part`Adds ${{ extra }} extra seat`, other: part`Adds ${{ extra }} extra seats` })}: +${{ price: usd(price) }}/month.`
        : price > 0
          ? gt`Adds +${{ price: usd(price) }}/month.`
          : memberEffect !== null && memberEffect.seatsLeft !== null
            ? gt`Uses included seats: no change to the bill.`
            : null;
  const refusal = role === "member" ? (memberEffect?.refusal ?? null) : null;
  const needsConfirm = role === "member" && (memberEffect?.needsConfirm ?? false);

  const send = async () => {
    if (emails.length === 0 || invalid.length > 0 || sending) return;
    setSending(true);
    setError(null);
    const answer = await commands.invite({
      emails: [...emails],
      role,
      dryRun: false,
      confirmExtraSeat: needsConfirm,
    });
    setSending(false);
    if ("error" in answer) {
      setError(answer.error);
      return;
    }
    const { sent, refused } = answer.value;
    const linked = sent.filter((invite) => invite.byLink);
    if (linked.length > 0) {
      setText(refused.map((entry) => entry.email).join("\n"));
      setError(
        refused.length === 0
          ? null
          : refused.map((entry) => `${entry.email}: ${entry.message}`).join("\n"),
      );
      setLinks(linked);
      return;
    }
    if (sent.length > 0) {
      toastManager.add({
        type: "success",
        title: gt`${plural({ count: sent.length }, { one: part`Invited ${{ count: sent.length }} person to ${{ team }}`, other: part`Invited ${{ count: sent.length }} people to ${{ team }}` })}`,
      });
    }
    if (refused.length === 0) return close();
    setText(refused.map((entry) => entry.email).join("\n"));
    setError(refused.map((entry) => `${entry.email}: ${entry.message}`).join("\n"));
  };

  const cards: ReadonlyArray<{
    readonly value: LibraosTeamInviteRole;
    readonly title: string;
    readonly line: string;
  }> = [
    { value: "member", title: gt({ context: "role in a LibraOS team" })`Member`, line: memberLine },
    {
      value: "viewer",
      title: gt({
        context: "role in a LibraOS team: sees use and billing, changes nothing",
      })`Viewer`,
      line: viewerLine,
    },
  ];

  const doneLabel = gt({ context: "button: closes the invite links" })`Done`;
  const errorLine =
    error === null ? null : (
      <p role="alert" className="whitespace-pre-line text-destructive-foreground text-sm">
        {error}
      </p>
    );
  if (links !== null) {
    return (
      // A stray click must not drop links that are shown once.
      <Dialog
        open={open}
        disablePointerDismissal
        onOpenChange={(next) => (next ? onOpenChange(true) : close())}
      >
        <DialogPopup className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{gt`Invite links for ${{ team }}`}</DialogTitle>
            <DialogDescription>
              {gt`LibraOS emailed no one. Copy each link and send it to its person yourself.`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="space-y-3">
              <TeamInviteLinks invites={links} />
              {errorLine}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button onClick={doneWithLinks}>{doneLabel}</Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{gt`Invite people to ${{ team }}`}</DialogTitle>
          <DialogDescription>
            {byLink
              ? gt`You get a link for each person. A link works once, for 7 days.`
              : gt`Each address gets an email to join.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4">
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium text-foreground">{gt`Email addresses`}</span>
              <Textarea
                aria-label={gt`Email addresses`}
                placeholder={gt`ann@example.com, bob@example.com`}
                rows={3}
                value={text}
                onChange={(event) => setText(event.currentTarget.value)}
              />
            </label>
            {invalid.length > 0 ? (
              <p className="text-destructive-foreground text-xs">
                {gt`Not an email address: ${{ addresses: invalid.join(", ") }}`}
              </p>
            ) : null}
            <div role="radiogroup" aria-label={gt`Role`} className="grid gap-2 sm:grid-cols-2">
              {cards.map((card) => (
                <button
                  key={card.value}
                  type="button"
                  role="radio"
                  aria-checked={role === card.value}
                  data-testid={`invite-role-${card.value}`}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-start text-sm transition-colors",
                    role === card.value
                      ? "border-primary bg-primary/6"
                      : "border-border hover:bg-accent/50",
                  )}
                  onClick={() => setRole(card.value)}
                >
                  <span className="block font-medium text-foreground">{card.title}</span>
                  <span className="block text-muted-foreground text-xs">{card.line}</span>
                </button>
              ))}
            </div>
            {refusal === null ? (
              effectLine === null ? null : (
                <p className="text-sm text-foreground" data-testid="invite-effect">
                  {effectLine}
                </p>
              )
            ) : (
              <p className="text-sm text-warning-foreground" data-testid="invite-effect">
                {refusal.code === "seat_needed"
                  ? gt`No seat is left, and this team can't add one. Invite them as Viewers, or remove someone first.`
                  : refusal.message}
              </p>
            )}
            {errorLine}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            {gt`Cancel`}
          </Button>
          <Button
            disabled={emails.length === 0 || invalid.length > 0 || sending || refusal !== null}
            onClick={() => void send()}
          >
            {needsConfirm
              ? gt`Invite and pay +${{ price: usd(price) }}/month`
              : inviteButtonLabel(role, emails.length, byLink, messages)}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

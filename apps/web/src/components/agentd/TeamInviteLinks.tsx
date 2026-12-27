import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { LibraosTeamSentInvite } from "@t3tools/contracts/libraosTeams";
import { useGT } from "gt-react";
import { CheckIcon, CopyIcon, TriangleAlertIcon } from "lucide-react";
import { useId, useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useLibraosTeamCommands } from "../../lib/libraosTeamsState";
import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Label } from "../ui/label";
import { toastManager } from "../ui/toast";
import { inviteLinksText } from "./libraosTeams.logic";

// "Generate invite links" (libraos/cloud#886): LibraOS emails no invite, and Console
// answers each new invite's join link once. A link joins whoever holds it as that person, so the
// app shows it to the owner and nothing else: no log, no storage, no telemetry.

const reportCopyFailure = (error: Error) =>
  toastManager.add({ type: "error", title: error.message });

/** What the owner must know about the links: with the setting on, and beside the links. */
function InviteLinksWarning() {
  const gt = useGT();
  return (
    <Alert variant="warning" data-testid="invite-links-warning">
      <TriangleAlertIcon />
      <AlertDescription>
        {gt`Each link is shown once, and anyone who has it can join as that person. Share it only with them.`}
      </AlertDescription>
    </Alert>
  );
}

/** The Team's setting as Console last read it; a change shows as made until it is read again. */
export function InviteByLinkSetting({
  environmentId,
  saved,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly saved: boolean;
}) {
  const gt = useGT();
  const id = useId();
  const commands = useLibraosTeamCommands(environmentId);
  const [asked, setAsked] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (asked !== null && asked === saved && !saving) setAsked(null);
  const on = asked ?? saved;
  const change = async (next: boolean) => {
    setAsked(next);
    setSaving(true);
    setError(null);
    const answer = await commands.setInviteByLink(next);
    setSaving(false);
    if ("error" in answer) {
      setAsked(null);
      setError(answer.error);
      return;
    }
    setAsked(answer.value.inviteByLink);
  };
  return (
    <div className="space-y-2 rounded-lg border px-3 py-2.5 text-sm" data-testid="invite-by-link">
      <div className="flex items-start gap-2">
        <Checkbox
          id={id}
          className="mt-0.5"
          checked={on}
          disabled={!commands.canChange || saving}
          aria-describedby={`${id}-line`}
          onCheckedChange={(checked) => void change(checked)}
        />
        <div className="min-w-0 space-y-0.5">
          <Label htmlFor={id}>{gt`Generate invite links`}</Label>
          <p id={`${id}-line`} className="text-muted-foreground text-xs">
            {gt`Invites give you a link to share instead of an email.`}
          </p>
        </div>
      </div>
      {on ? <InviteLinksWarning /> : null}
      {error === null ? null : (
        <p role="alert" className="text-destructive-foreground text-xs">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * The links of the invites just sent, each with Copy, and Copy all. They are this view's props
 * only: closing it drops them, and a lost link is replaced by inviting the address again.
 */
export function TeamInviteLinks({
  invites,
}: {
  readonly invites: ReadonlyArray<LibraosTeamSentInvite>;
}) {
  const gt = useGT();
  const all = inviteLinksText(invites);
  const copyAll = useCopyToClipboard({ onError: reportCopyFailure });
  return (
    <div className="space-y-3">
      <InviteLinksWarning />
      {all === "" ? null : (
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="outline"
            onClick={() => copyAll.copyToClipboard(all, undefined)}
          >
            {copyAll.isCopied ? <CheckIcon /> : <CopyIcon />}
            {copyAll.isCopied ? gt`Copied` : gt`Copy all`}
          </Button>
        </div>
      )}
      <ul className="divide-y divide-border rounded-lg border" data-testid="invite-links">
        {invites.map((invite) => (
          <InviteLinkRow key={invite.id} invite={invite} />
        ))}
      </ul>
    </div>
  );
}

function InviteLinkRow({ invite }: { readonly invite: LibraosTeamSentInvite }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({ onError: reportCopyFailure });
  const url = invite.inviteUrl;
  return (
    <li className="space-y-1 px-3 py-2.5 text-sm" data-testid="invite-link">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 truncate font-medium text-foreground">{invite.email}</span>
        {url === null ? null : (
          <Button
            size="xs"
            variant="outline"
            aria-label={gt`Copy the link for ${{ email: invite.email }}`}
            onClick={() => copyToClipboard(url, undefined)}
          >
            {isCopied ? <CheckIcon /> : <CopyIcon />}
            {isCopied ? gt`Copied` : gt({ context: "button: copies one invite link" })`Copy`}
          </Button>
        )}
      </div>
      {url === null ? (
        <p className="text-warning-foreground text-xs">
          {gt`No link came back for this address. Invite it again to get one.`}
        </p>
      ) : (
        <p className="select-all break-all font-mono text-muted-foreground text-xs">{url}</p>
      )}
    </li>
  );
}

import { useAtomValue } from "@effect/atom-react";
import { Link, useLocation } from "@tanstack/react-router";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { T, useGT } from "gt-react";
import { useId, useRef, useState, type FormEvent } from "react";

import { agentdEnvironment } from "../../lib/agentdState";
import { useLibraosSignIn } from "../../lib/libraosGatewayState";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { ExternalLinkButton } from "../agentd/GitHubAppInstall";
import { libraosConsoleOrigin } from "../agentd/libraosConsole";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { SETTINGS_NAV_LABELS, type SettingsPath } from "../settings/settingsSearch";
import {
  consoleTeamInvitation,
  joinedPersonName,
  joinTeamReturnPath,
  parseTeamInvitation,
} from "./JoinTeamScreen.logic";

const SETTINGS_PATHS = Object.keys(SETTINGS_NAV_LABELS) as SettingsPath[];

export function JoinTeamScreen() {
  const gt = useGT();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const environmentId = usePrimaryEnvironmentId();
  const returnPath = joinTeamReturnPath(
    useLocation({ select: (location) => location.search.from }),
    SETTINGS_PATHS,
  );
  const canJoin = useAtomValue(agentdEnvironment.joinTeam.permissionAtom(environmentId));
  const joinTeam = useAtomCommand(agentdEnvironment.joinTeam, {
    reportFailure: false,
    reportDefect: false,
  });
  const signIn = useLibraosSignIn(environmentId);
  const [preview, setPreview] = useState<{ host: string; insecure: boolean } | null>(null);
  // Held only to open in the browser: its token goes to Console there and nowhere else.
  const [consoleInvite, setConsoleInvite] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isJoining, setIsJoining] = useState(false);
  const [joined, setJoined] = useState<{ host: string; person: string | null } | null>(null);
  // Off macOS and Windows, Electron opens links through xdg-open, whose arguments other local
  // accounts can read, so the desktop never hands it the invite's token.
  const desktopPlatform = window.desktopBridge?.getClientPlatform();
  const canOpenInvite =
    desktopPlatform === undefined || desktopPlatform === "darwin" || desktopPlatform === "win32";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const field = inputRef.current;
    if (field === null || environmentId === null || !canJoin || isJoining) return;

    const link = field.value;
    field.value = "";
    setPreview(null);
    const teamPlanInvite = consoleTeamInvitation(link, libraosConsoleOrigin);
    setConsoleInvite(teamPlanInvite);
    if (teamPlanInvite !== null) {
      setError(null);
      return;
    }
    const invitation = parseTeamInvitation(link);
    if (!invitation.ok) {
      setError(
        invitation.reason === "https-required"
          ? gt("Use an HTTPS invitation link. HTTP is only allowed for a server on this computer.")
          : invitation.reason === "invalid-ticket"
            ? gt(
                "This link must contain one valid LibraOS Engine device ticket. Ask your team for a new link.",
              )
            : gt("Paste a complete LibraOS Engine team invitation link."),
      );
      field.focus();
      return;
    }

    const { host, server, ticket } = invitation;
    setError(null);
    setIsJoining(true);
    const result = await joinTeam({ environmentId, input: { server, ticket } });
    setIsJoining(false);
    if (result._tag === "Failure") {
      const cause = squashAtomCommandFailure(result);
      setError(
        cause instanceof Error && cause.message
          ? cause.message.replaceAll(ticket, "[redacted]")
          : gt("Could not join the team. Try again with a new invitation link."),
      );
      return;
    }
    setJoined({
      host,
      person: joinedPersonName(result.value.output.replaceAll(ticket, "[redacted]")),
    });
  }

  return (
    <div className="mx-auto max-w-md space-y-5 text-center">
      <div className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight text-foreground">
          <T>Connect to an Engine team server</T>
        </h1>
        <p className="text-sm text-muted-foreground">
          <T>
            For self-hosted LibraOS Engine team servers. Invited to a LibraOS Team? Accept the email
            invite, then sign in with LibraOS.
          </T>
        </p>
      </div>
      {joined ? (
        <div className="space-y-2 break-words" role="status">
          <p className="font-medium">{gt("Joined the team at {host}.", { host: joined.host })}</p>
          {joined.person ? (
            <p className="text-sm text-muted-foreground">
              {gt("You joined as {person}.", { person: joined.person })}
            </p>
          ) : null}
        </div>
      ) : (
        <form className="space-y-4" autoComplete="off" onSubmit={submit}>
          <div className="space-y-2 text-start">
            <Label htmlFor={inputId}>
              <T>Engine invitation link</T>
            </Label>
            <Input
              nativeInput
              id={inputId}
              ref={inputRef}
              type="password"
              autoComplete="off"
              disabled={isJoining}
              aria-invalid={error !== null}
              onChange={(event) => {
                const link = event.currentTarget.value;
                const teamPlanInvite = consoleTeamInvitation(link, libraosConsoleOrigin);
                const invitation = parseTeamInvitation(link);
                setConsoleInvite(teamPlanInvite);
                setPreview(
                  teamPlanInvite === null && invitation.ok
                    ? { host: invitation.host, insecure: invitation.insecure }
                    : null,
                );
                setError(null);
              }}
            />
            {preview ? (
              <div role="status" className="space-y-1 break-words text-sm text-muted-foreground">
                <p>{gt("Team server: {host}", { host: preview.host })}</p>
                {preview.insecure ? (
                  <p className="text-warning-foreground">
                    <T>
                      This connection is not encrypted. Join only if you trust the local server.
                    </T>
                  </p>
                ) : null}
              </div>
            ) : null}
            {consoleInvite ? (
              <div className="space-y-2 pt-1 text-sm">
                <p role="status">
                  {canOpenInvite ? (
                    <T>
                      This is a LibraOS Team invitation. Open it in your browser to join the team,
                      then sign in to LibraOS here with the invited email.
                    </T>
                  ) : (
                    <T>
                      This is a LibraOS Team invitation. Open the link from your invitation email in
                      your browser to join the team, then sign in to LibraOS here with the invited
                      email.
                    </T>
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  {canOpenInvite ? (
                    <ExternalLinkButton href={consoleInvite}>
                      <T>Open in browser</T>
                    </ExternalLinkButton>
                  ) : null}
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!signIn.canChange}
                    onClick={() => void signIn.start()}
                  >
                    <T>Sign in to LibraOS</T>
                  </Button>
                </div>
              </div>
            ) : null}
            {error ? (
              <p role="alert" className="whitespace-pre-wrap break-words text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </div>
          {!canJoin ? (
            <p className="text-sm text-muted-foreground">
              <T>
                Connecting to an Engine team server requires maintenance access to this environment.
              </T>
            </p>
          ) : null}
          <Button type="submit" disabled={!canJoin || isJoining}>
            {isJoining
              ? gt("Connecting…")
              : gt("Connect", { $context: "button, joins an Engine team server" })}
          </Button>
        </form>
      )}
      <div>
        <Button
          variant={joined ? "default" : "link"}
          render={
            returnPath === null ? (
              <Link to="/welcome" search={{ screen: undefined }} hash={true} />
            ) : (
              <Link to={returnPath} />
            )
          }
        >
          {joined
            ? gt("Done", { $context: "button, exits a finished setup step" })
            : gt("Back", { $context: "button, returns to the previous setup step" })}
        </Button>
      </div>
    </div>
  );
}

import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { LibraosNoModelsRefusal } from "@t3tools/contracts/libraosTeams";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { CircleAlertIcon, XIcon } from "lucide-react";

import { useLibraosTeamAccounts } from "../../lib/libraosTeamsState";
import { Alert, AlertAction, AlertDescription } from "../ui/alert";
import { Button, InlineButton } from "../ui/button";

/**
 * Why the account in use has no LibraOS models: its owner gave their seat (billing only), or the
 * person views it; null while it has them, or while Console says nothing of Teams.
 */
export function useLibraosNoModels(
  environmentId: EnvironmentId | null | undefined,
): { readonly kind: LibraosNoModelsRefusal; readonly team: string } | null {
  const { current } = useLibraosTeamAccounts(environmentId ?? undefined);
  if (current === null || current.canUseModels) return null;
  return { kind: current.role === "viewer" ? "viewer" : "billing-only", team: current.name };
}

/** The one line that says why, and what to use instead. */
function LibraosNoModelsLine({
  kind,
  team,
}: {
  readonly kind: LibraosNoModelsRefusal;
  readonly team: string | null;
}) {
  if (team === null) {
    return kind === "viewer" ? (
      <T>
        You view this team as a Viewer, so LibraOS models aren't available here. Use your own Claude
        or ChatGPT subscription, or switch to a team where you have a seat.
      </T>
    ) : (
      <T>
        This account is billing only, so LibraOS models aren't available here. Use your own Claude
        or ChatGPT subscription, or switch to a team where you have a seat.
      </T>
    );
  }
  return kind === "viewer" ? (
    <T>
      You view{" "}
      <strong>
        <Var>{team}</Var>
      </strong>{" "}
      as a Viewer, so LibraOS models aren't available here. Use your own Claude or ChatGPT
      subscription, or switch to a team where you have a seat.
    </T>
  ) : (
    <T>
      <strong>
        <Var>{team}</Var>
      </strong>{" "}
      is billing only, so LibraOS models aren't available here. Use your own Claude or ChatGPT
      subscription, or switch to a team where you have a seat.
    </T>
  );
}

/** Opens All teams, where a row switches. */
function useOpenAllTeams() {
  const navigate = useNavigate();
  return () => void navigate({ to: "/settings/team", search: { view: "all" } });
}

/** The model picker's line under its list, with Switch team. */
export function LibraosNoModelsNotice({
  kind,
  team,
  onRequestClose,
}: {
  readonly kind: LibraosNoModelsRefusal;
  readonly team: string;
  readonly onRequestClose: (() => void) | undefined;
}) {
  const gt = useGT();
  const openAllTeams = useOpenAllTeams();
  return (
    <p
      className="shrink-0 border-t border-border/70 px-3 py-2 text-xs leading-snug text-muted-foreground"
      data-testid="libraos-no-models"
    >
      <LibraosNoModelsLine kind={kind} team={team} />{" "}
      <InlineButton
        onClick={() => {
          onRequestClose?.();
          openAllTeams();
        }}
      >
        {gt`Switch team`}
      </InlineButton>
    </p>
  );
}

/** A turn the Gateway refused for want of a seat: the same line and Switch team, no raw code. */
export function LibraosNoModelsThreadError({
  environmentId,
  refusal,
  onDismiss,
}: {
  readonly environmentId: EnvironmentId;
  readonly refusal: LibraosNoModelsRefusal;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const openAllTeams = useOpenAllTeams();
  const { current } = useLibraosTeamAccounts(environmentId);
  // The account in use now, when it is still the one without models; else the refusal's own kind.
  const team = current !== null && !current.canUseModels ? current.name : null;
  return (
    <div className="pointer-events-auto mx-auto w-fit max-w-[min(48rem,calc(100%-2rem))] pt-3">
      <Alert variant="warning" surface="glass" controlAlignment="first-line">
        <CircleAlertIcon />
        <AlertDescription>
          <p data-testid="libraos-no-models-error">
            <LibraosNoModelsLine kind={refusal} team={team} />
          </p>
        </AlertDescription>
        <AlertAction>
          <Button variant="outline" size="sm" onClick={openAllTeams}>
            {gt`Switch team`}
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label={gt`Dismiss error`} onClick={onDismiss}>
            <XIcon />
          </Button>
        </AlertAction>
      </Alert>
    </div>
  );
}

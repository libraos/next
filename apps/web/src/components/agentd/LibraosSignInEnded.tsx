import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { CircleAlertIcon, XIcon } from "lucide-react";

import { ExpandableText } from "../settings/ExpandableText";
import { Alert, AlertAction, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { workspaceMachineAtom } from "./cloudAccounts";
import { LibraosAccountSignIn } from "./LibraosSignIn";

const REQUEST_ID = /\brequest[ _-]?id["']?\s*[:=]?\s*["']?([A-Za-z0-9][\w-]{5,})/i;

/** A turn that failed because the LibraOS sign-in ended: what to do, then the agent's own text. */
export function LibraosSignInEndedText({ error }: { readonly error: string }) {
  const gt = useGT();
  const requestId = REQUEST_ID.exec(error)?.[1];
  return (
    <div className="space-y-1" data-testid="libraos-sign-in-ended">
      <p className="font-medium">
        <T>Your LibraOS sign-in has ended.</T>
      </p>
      <p>
        <T>Sign in again, then send your message once more.</T>
      </p>
      <ExpandableText
        className="text-muted-foreground text-xs"
        text={error}
        collapsedText={requestId === undefined ? "" : gt`Request ID: ${{ requestId }}`}
      />
    </div>
  );
}

/** The chat's banner for such a turn, with the sign-in itself; signed in again, it goes. */
export function LibraosSignInEndedThreadError({
  environmentId,
  error,
  provider,
  onDismiss,
}: {
  readonly environmentId: EnvironmentId;
  readonly error: string;
  readonly provider: string | null;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  // A Cloud workspace is handed its key by this computer, so the sign-in is this computer's.
  const workspace = useAtomValue(workspaceMachineAtom(environmentId));
  return (
    <div className="pointer-events-auto mx-auto w-fit max-w-[min(48rem,calc(100%-2rem))] pt-3">
      <Alert variant="warning" surface="glass" controlAlignment="first-line">
        <CircleAlertIcon />
        <AlertDescription>
          {provider ? <p className="font-medium">{provider}</p> : null}
          <LibraosSignInEndedText error={error} />
          <div className="pt-1">
            <LibraosAccountSignIn
              environmentId={workspace ? undefined : environmentId}
              onSignedIn={onDismiss}
            />
          </div>
        </AlertDescription>
        <AlertAction>
          <Button variant="ghost" size="icon-xs" aria-label={gt`Dismiss error`} onClick={onDismiss}>
            <XIcon />
          </Button>
        </AlertAction>
      </Alert>
    </div>
  );
}

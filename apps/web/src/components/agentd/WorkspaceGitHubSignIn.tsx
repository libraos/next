import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { agentdEnvironment } from "../../lib/agentdState";
import { Button } from "../ui/button";
import { useReasonText } from "./amounts";
import type { GitHubSignInNeededError } from "./cloudRun.logic";
import { ExternalLinkButton } from "./GitHubAppInstall";
import { cancelGitHubSignIn, signInToGitHub, useGitHubSignIn } from "./workspaceGitHub";

const DEVICE_PAGE = "https://github.com/login/device";

/** What a workspace is asked about: which one, on whose Engine. */
interface OfWorkspace {
  readonly engine: EnvironmentId;
  readonly name: string;
}

interface SignInProps {
  /** It is signed in, and this is for another account. */
  readonly another?: boolean;
  /** The sign-in this button started is done. */
  readonly onSignedIn?: () => void;
}

/** The Machines page's address with a workspace's Credentials open at GitHub. */
export const workspaceGitHubHash = (name: string) => `github-${name}`;

/** The other ways on while no code waits: the workspace on Machines, and trying again. */
export function GitHubSignInOtherWays({
  engine,
  name,
  size,
  onRetry,
}: OfWorkspace & { readonly size: "xs" | "sm"; readonly onRetry: () => void }) {
  if (useGitHubSignIn(engine, name)?.kind === "code") return null;
  return (
    <>
      <Button
        size={size}
        variant="outline"
        render={<Link to="/machines" hash={workspaceGitHubHash(name)} />}
      >
        <T>Open Machines</T>
      </Button>
      <Button
        size={size}
        variant="outline"
        onPointerDown={(event) => event.preventDefault()}
        onClick={onRetry}
      >
        <T>Retry</T>
      </Button>
    </>
  );
}

/** The next thing to press: the sign-in, or while its code waits, the copy, the page and Cancel. */
export function GitHubSignInButtons({
  engine,
  name,
  another = false,
  onSignedIn,
}: OfWorkspace & SignInProps) {
  const signIn = useGitHubSignIn(engine, name);
  const allowed = useAtomValue(agentdEnvironment.workspaceCredential.permissionAtom(engine));
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  if (signIn?.kind === "code")
    return (
      <>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => copyToClipboard(signIn.userCode, undefined)}
        >
          {isCopied ? <T>Copied</T> : <T>Copy code</T>}
        </Button>
        <ExternalLinkButton href={DEVICE_PAGE}>
          <T>Open GitHub</T>
        </ExternalLinkButton>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => void cancelGitHubSignIn(engine, name)}
        >
          <T>Cancel sign-in</T>
        </Button>
      </>
    );
  return (
    <Button
      type="button"
      size="xs"
      disabled={!allowed || signIn?.kind === "starting"}
      onClick={() => void signInToGitHub(engine, name).then((done) => done && onSignedIn?.())}
    >
      {signIn?.kind === "starting" ? (
        <T>Getting a code…</T>
      ) : another || signIn?.kind === "signedIn" ? (
        <T>Sign in as another account</T>
      ) : (
        <T>Sign in to GitHub</T>
      )}
    </Button>
  );
}

/** Where the sign-in stands, in words; null before one. */
function useGitHubSignInText({ engine, name }: OfWorkspace): string | null {
  const gt = useGT();
  const reasonText = useReasonText();
  const signIn = useGitHubSignIn(engine, name);
  switch (signIn?.kind) {
    case undefined:
    case "starting":
      return null;
    case "code":
      return gt`Enter this one-time code on GitHub: ${{ code: signIn.userCode }}`;
    case "signedIn":
      return gt`Signed in to GitHub as ${{ account: signIn.login }}`;
    case "failed":
      break;
  }
  const { code, message } = signIn.error;
  switch (code) {
    case "github_code_expired":
      return gt`The one-time code ran out before it was used. Sign in again for a new one.`;
    case "github_declined":
      return gt`The sign-in was declined on GitHub. You can try again.`;
    case "github_cancelled":
      return gt`The GitHub sign-in was cancelled. You can try again.`;
    case "not_found":
      return gt`Workspace ${{ name }} is no longer there. Check it under Machines, then try again.`;
    case "not_running":
      return gt`Workspace ${{ name }} isn’t running. Wake it under Machines, then try again.`;
    case "unreachable":
      return gt`The connection to workspace ${{ name }} ended before the sign-in was done. Try again in a moment.`;
    default:
      return reasonText(message);
  }
}

/** The sign-in as Credentials and Continue in Cloud show it: its state over its buttons. */
export function WorkspaceGitHubSignIn({
  engine,
  name,
  another = false,
  onSignedIn,
}: OfWorkspace & SignInProps) {
  const signIn = useGitHubSignIn(engine, name);
  const text = useGitHubSignInText({ engine, name });
  return (
    <div className="space-y-2">
      <div aria-live="polite">
        {signIn?.kind === "code" ? (
          <p>
            <T>
              Enter this one-time code on GitHub:{" "}
              <span className="font-mono font-semibold">
                <Var>{signIn.userCode}</Var>
              </span>
              . The sign-in stays in your workspace.
            </T>
          </p>
        ) : text === null ? null : (
          <p className={signIn?.kind === "failed" ? "text-destructive" : undefined}>{text}</p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <GitHubSignInButtons
          engine={engine}
          name={name}
          another={another}
          {...(onSignedIn === undefined ? {} : { onSignedIn })}
        />
      </div>
    </div>
  );
}

/** Why the workspace can't get the project's code, and where else a sign-in is given. */
export function useGitHubNeededText(needed: GitHubSignInNeededError): string {
  const gt = useGT();
  const { workspace, repo } = needed;
  return needed.noAccess
    ? gt`The GitHub account your cloud workspace is signed in to can’t open ${{ repo }}. Sign in as another account, or get access to it on GitHub and choose Retry.`
    : gt`Your cloud workspace isn’t signed in to GitHub, so it can’t get ${{ repo }}. You can also sign it in under Machines → ${{ workspace }} → Credentials.`;
}

/** The composer's notice while a Send waits for the sign-in: its one line changes with it. */
export function GitHubNeededNotice({
  engine,
  needed,
  part,
}: {
  readonly engine: EnvironmentId;
  readonly needed: GitHubSignInNeededError;
  readonly part: "title" | "description";
}) {
  const gt = useGT();
  const signIn = useGitHubSignIn(engine, needed.workspace);
  const text = useGitHubSignInText({ engine, name: needed.workspace });
  const why = useGitHubNeededText(needed);
  if (part === "description")
    return signIn?.kind === "code"
      ? gt`This goes on by itself once your workspace is signed in.`
      : signIn?.kind === "failed"
        ? text
        : why;
  return (
    <span aria-live="polite">
      {signIn?.kind === "code"
        ? text
        : needed.noAccess
          ? gt`Not sent yet: Cloud can’t open ${{ repo: needed.repo }}`
          : gt`Not sent yet: Cloud needs a GitHub sign-in`}
    </span>
  );
}

import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type {
  AgentdWorkspaceCredential,
  AgentdWorkspaceCredentialInput,
  AgentdWorkspaceError,
} from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { create } from "zustand";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { agentdEnvironment } from "../../lib/agentdState";
import { unansweredWorkspaceError } from "./workspaceConnect";

/** Where a workspace's sign-in to GitHub stands; nothing for one not started here. */
export type GitHubSignIn =
  | { readonly kind: "starting" }
  | { readonly kind: "code"; readonly userCode: string; readonly attempt: string }
  /** `copied`: with this computer's sign-in, not one of its own. */
  | { readonly kind: "signedIn"; readonly login: string; readonly copied?: true }
  | { readonly kind: "failed"; readonly error: AgentdWorkspaceError };

const keyOf = (engine: EnvironmentId, name: string) => `${engine}\n${name}`;

// By workspace, so the chat, the dialog and the Machines page show the same one.
const useGitHubSignIns = create<Readonly<Record<string, GitHubSignIn>>>(() => ({}));

export const useGitHubSignIn = (engine: EnvironmentId, name: string): GitHubSignIn | undefined =>
  useGitHubSignIns((signIns) => signIns[keyOf(engine, name)]);

const read = (engine: EnvironmentId, name: string) =>
  useGitHubSignIns.getState()[keyOf(engine, name)];

/** Also for a sign-in copied in, or cleared (null). */
export function setGitHubSignIn(engine: EnvironmentId, name: string, now: GitHubSignIn | null) {
  const { [keyOf(engine, name)]: _previous, ...others } = useGitHubSignIns.getState();
  useGitHubSignIns.setState(
    now === null ? others : { ...others, [keyOf(engine, name)]: now },
    true,
  );
}

async function ask(
  engine: EnvironmentId,
  input: Pick<AgentdWorkspaceCredentialInput, "name" | "action" | "attempt">,
): Promise<AgentdWorkspaceCredential> {
  const result = await runAtomCommand(
    appAtomRegistry,
    agentdEnvironment.workspaceCredential,
    { environmentId: engine, input: { ...input, item: "github-token" } },
    { reportFailure: false },
  );
  return result._tag === "Success"
    ? result.value
    : { kind: "error", error: unansweredWorkspaceError() };
}

/** GitHub's device sign-in inside the workspace, from the click to how it ended: true signed in. */
export async function signInToGitHub(engine: EnvironmentId, name: string): Promise<boolean> {
  const now = read(engine, name)?.kind;
  if (now === "starting" || now === "code") return false;
  setGitHubSignIn(engine, name, { kind: "starting" });
  let answer = await ask(engine, { name, action: "signIn" });
  if (answer.kind === "gitHubCode") {
    const { userCode, attempt } = answer;
    setGitHubSignIn(engine, name, { kind: "code", userCode, attempt });
    answer = await ask(engine, { name, action: "signInWait", attempt });
  }
  if (answer.kind === "gitHubSignedIn") {
    setGitHubSignIn(engine, name, { kind: "signedIn", login: answer.login });
    return true;
  }
  const error = answer.kind === "error" ? answer.error : unansweredWorkspaceError();
  setGitHubSignIn(engine, name, { kind: "failed", error });
  return false;
}

/** Ends it inside too; whoever waits for it hears that. */
export async function cancelGitHubSignIn(engine: EnvironmentId, name: string): Promise<void> {
  const now = read(engine, name);
  if (now?.kind === "code")
    await ask(engine, { name, action: "signInCancel", attempt: now.attempt });
}

type SignedIn = Extract<GitHubSignIn, { kind: "signedIn" }>;

/** Each time the workspace is signed in to GitHub, wherever in the app that was started. */
export function onGitHubSignIn(
  engine: EnvironmentId,
  name: string,
  signedIn: (now: SignedIn) => void,
): () => void {
  let before = read(engine, name);
  return useGitHubSignIns.subscribe(() => {
    const now = read(engine, name);
    if (now === before) return;
    before = now;
    if (now?.kind === "signedIn") signedIn(now);
  });
}

export const nextGitHubSignIn = (engine: EnvironmentId, name: string) =>
  new Promise<void>((resolve) => {
    const stop = onGitHubSignIn(engine, name, () => {
      stop();
      resolve();
    });
  });

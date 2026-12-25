import {
  AgentdGitHubRepository,
  type AgentdError,
  type AgentdWorkspaceActionResult,
  type AgentdWorkspaceCredential,
  type AgentdWorkspaceCredentialHere,
  type AgentdWorkspaceCredentialInput,
  type AgentdWorkspaceFilled,
  type AgentdWorkspaceToSet,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import type { ProcessRunner } from "../processRunner.ts";
import {
  UNSUPPORTED,
  lines,
  record,
  text,
  workspaceErrorOf,
  type Output,
} from "./agentdWorkspaces.ts";

const FAILED = "LibraOS Engine didn’t finish the command.";
const OLDER = "This LibraOS Engine can’t set credentials in a workspace. Update LibraOS Engine.";
const NO_GITHUB =
  "This computer has no GitHub sign-in to copy. Run gh auth login here, or sign in inside the workspace.";
const CHECKOUT_FAILED = "The workspace didn’t finish checking the repository out.";
// GitHub's CLI refuses any clone while signed out, also of a public repository.
const GH_SIGNED_OUT = /\bgh auth login\b/;
const GIT_REFUSED =
  /could not read Username|terminal prompts disabled|Authentication failed|Repository not found/i;
// A signed-in account that can't read the repository: gh's words, then git's, then an organization
// that hasn't let this sign-in through its single sign-on.
const NO_ACCESS =
  /Could not resolve to a Repository|Repository not found|requested URL returned error: 403|organization SAML enforcement/i;
const OTHER_REPOSITORY = "libraos-next: another repository is there";
const isRepository = Schema.is(AgentdGitHubRepository);
const CHECKED = ["ready", "not_set", "not_signed_in", "unknown"] as const;
const SOURCES = ["workspace_key", "person", "sign_in", "console"] as const;

const refused = (
  code: "failed" | "invalid_value" | "github_sign_in_needed" | "github_no_access",
  message: string,
) => ({ kind: "error", error: { code, message } }) satisfies AgentdWorkspaceCredential;

/** `workspace check` or `set`'s one line; the item is the one asked for, so it isn't read. */
export function credentialAnswerOf(output: Output): AgentdWorkspaceCredential {
  const last = lines(output.stdout).at(-1);
  const refusal = workspaceErrorOf(last?.error, FAILED);
  if (refusal !== null) return { kind: "error", error: refusal };
  if (output.code !== 0)
    return UNSUPPORTED.test(output.stderr) || UNSUPPORTED.test(output.stdout)
      ? refused("failed", OLDER)
      : refused("failed", FAILED);
  const set = record(last?.set);
  if (set?.state === "set" || set?.state === "cleared")
    return { kind: "state", state: set.state, reason: null, here: null };
  const check = record(last?.check);
  if (check === null) return refused("failed", FAILED);
  const state = CHECKED.find((word) => word === check.state) ?? "unknown";
  const source = state === "ready" ? SOURCES.find((word) => word === check.source) : undefined;
  return {
    kind: "state",
    state,
    reason: state === "ready" ? null : text(check.reason),
    ...(source === undefined ? {} : { source }),
    here: null,
  };
}

/**
 * Whether a `set` got Engine's own answer, done or refused. A run that ended without one (a
 * timeout, a lost connection) may have made the change all the same.
 */
export const engineAnswered = (output: Output) => {
  const last = lines(output.stdout).at(-1);
  return record(last?.set) !== null || record(last?.error) !== null;
};

const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

/** Engine removes keys from its messages; a token piped in is taken out here as well. */
function withoutSecret(answer: AgentdWorkspaceCredential, secret: string) {
  if (answer.kind !== "error" || secret === "") return answer;
  return {
    ...answer,
    error: { ...answer.error, message: answer.error.message.split(secret).join("[redacted]") },
  };
}

/** What `workspace check` and `set` do; signing in to GitHub is `agentdWorkspaceGitHub.ts`'s. */
export type WorkspaceCredentialInput = AgentdWorkspaceCredentialInput & {
  readonly action: "check" | "set" | "clear" | "copy";
};

export const makeWorkspaceCredentials = ({
  binary,
  runProcess,
}: {
  readonly binary: Effect.Effect<string, AgentdError>;
  readonly runProcess: ProcessRunner["Service"]["run"];
}) => {
  const engine = Effect.fn("AgentdWorkspaceCredentials.engine")(function* (
    args: ReadonlyArray<string>,
    stdin?: string,
  ) {
    const command = yield* binary;
    // Set and check connect over SSH to the workspace.
    return credentialAnswerOf(
      yield* runProcess({
        command,
        args,
        stdin,
        timeout: "2 minutes",
        maxOutputBytes: 65_536,
      }).pipe(Effect.orElseSucceed((): Output => ({ stdout: "", stderr: "", code: null }))),
    );
  });

  /** One line a command on this computer printed; "" when it failed or isn't installed. */
  const local = (command: string, args: ReadonlyArray<string>) =>
    runProcess({ command, args, timeout: "15 seconds", maxOutputBytes: 65_536 }).pipe(
      Effect.map((output) => (output.code === 0 ? output.stdout.trim() : "")),
      Effect.orElseSucceed(() => ""),
    );

  const gitIdentity = () =>
    Effect.all(
      [
        local("git", ["config", "--global", "--get", "user.name"]),
        local("git", ["config", "--global", "--get", "user.email"]),
      ],
      { concurrency: "unbounded" },
    );
  const githubAccount = () =>
    local("gh", ["api", "user", "--jq", ".login"]).pipe(
      Effect.map((login) => (GITHUB_LOGIN.test(login) ? login : null)),
    );

  const offer = Effect.fn("AgentdWorkspaceCredentials.offer")(function* (
    item: AgentdWorkspaceCredentialInput["item"],
  ) {
    if (item === "git-identity") {
      const [gitName, gitEmail] = yield* gitIdentity();
      return { gitName, gitEmail, githubAccount: null } satisfies AgentdWorkspaceCredentialHere;
    }
    if (item === "github-token")
      return {
        gitName: "",
        gitEmail: "",
        githubAccount: yield* githubAccount(),
      } satisfies AgentdWorkspaceCredentialHere;
    return null;
  });

  /** Read here and piped on, so the token reaches no client, argument or log. */
  const copyGithub = Effect.fn("AgentdWorkspaceCredentials.copyGithub")(function* (name: string) {
    const token = yield* local("gh", ["auth", "token", "--hostname", "github.com"]);
    if (token === "") return refused("failed", NO_GITHUB);
    return withoutSecret(
      yield* engine(["workspace", "set", name, "github-token", "--json"], `${token}\n`),
      token,
    );
  });

  const credential = Effect.fn("AgentdWorkspaceCredentials.credential")(function* ({
    name,
    item,
    action,
    value,
  }: WorkspaceCredentialInput) {
    const set = ["workspace", "set", name, item] as const;
    switch (action) {
      case "check": {
        const [answer, here] = yield* Effect.all(
          [engine(["workspace", "check", name, item, "--json"]), offer(item)],
          { concurrency: "unbounded" },
        );
        return answer.kind === "state" ? { ...answer, here } : answer;
      }
      case "clear":
        return yield* engine([...set, "--clear", "--json"]);
      case "set":
        if (value === undefined || value.trim() === "")
          return refused("invalid_value", "Enter a value to save.");
        return yield* engine([...set, "--json"], `${value.replace(/\n+$/, "")}\n`);
      case "copy":
        if (item !== "github-token") return refused("failed", FAILED);
        return yield* copyGithub(name);
    }
  });

  // One at a time in each workspace: a sign-in lets the Machines page and a held chat both ask, and
  // the second would take the first's unfinished folder for the checkout.
  const checkouts = new Map<string, Semaphore.Semaphore>();

  /**
   * What Engine's open does with `--repo` once GitHub is signed in inside. Engine doesn't go back to
   * it on a later open or wake (core#1832), so it runs here. Safe to run again.
   */
  const checkout = Effect.fn("AgentdWorkspaceCredentials.checkout")(function* (
    name: string,
    repo: string,
  ) {
    if (!isRepository(repo)) return refused("invalid_value", "Name the repository as OWNER/REPO.");
    let lock = checkouts.get(name);
    if (lock === undefined) checkouts.set(name, (lock = Semaphore.makeUnsafe(1)));
    return yield* lock.withPermit(checkOutNow(name, repo));
  });

  const checkOutNow = Effect.fnUntraced(function* (name: string, repo: string) {
    const dir = `src/${repo.slice(repo.indexOf("/") + 1)}`;
    const command = yield* binary;
    // A folder named after the repository can be another owner's (core#2196). Both forms of its
    // remote, as Git can be told to write either one for the other.
    const isIt = `{ git -C ${dir} config --get remote.origin.url; git -C ${dir} remote get-url origin; } 2>/dev/null | grep -Eiq '(^|[/@.])github\\.com(:[0-9]+)?[:/]+${repo.replaceAll(".", "\\.")}(\\.git)?/*$'`;
    const cloneWith = (clone: string) =>
      runProcess({
        command,
        args: [
          "workspace",
          "exec",
          name,
          "--",
          "sh",
          "-c",
          `if test -d ${dir}; then ${isIt} || { echo '${OTHER_REPOSITORY}' >&2; exit 1; }; else ${clone} ${dir}; fi && libraos-engine workspace setup --repo ${dir}`,
        ],
        timeout: "20 minutes",
        maxOutputBytes: 65_536,
        outputMode: "truncate",
      }).pipe(Effect.orElseSucceed((): Output => ({ stdout: "", stderr: "", code: null })));
    let output = yield* cloneWith(`gh repo clone ${repo}`);
    if (output.code !== 0 && output.stderr.includes(OTHER_REPOSITORY))
      return refused(
        "failed",
        `The folder ~/${dir} in workspace ${name} isn’t a checkout of ${repo}, so nothing was changed there. Rename or move that folder in the workspace, then try again.`,
      );
    if (output.code !== 0 && GH_SIGNED_OUT.test(output.stderr + output.stdout)) {
      output = yield* cloneWith(`GIT_TERMINAL_PROMPT=0 git clone https://github.com/${repo}.git`);
      if (output.code !== 0 && GIT_REFUSED.test(output.stderr + output.stdout))
        return refused(
          "github_sign_in_needed",
          `Workspace ${name} isn’t signed in to GitHub, so it can’t get ${repo}. Sign it in under Machines → ${name} → Credentials, then try again.`,
        );
    } else if (output.code !== 0 && NO_ACCESS.test(output.stderr + output.stdout)) {
      const signIn = yield* engine(["workspace", "check", name, "github-token", "--json"]);
      // The access LibraOS Console gave is widened there, not by another sign-in.
      if (signIn.kind !== "state" || signIn.source !== "console")
        return refused(
          "github_no_access",
          `The GitHub account workspace ${name} is signed in to can’t open ${repo}. Sign in with an account that can under Machines → ${name} → Credentials, then try again.`,
        );
    }
    if (output.code === 0)
      return {
        kind: "checked_out",
        name,
        repo,
      } satisfies AgentdWorkspaceActionResult;
    const said = (output.stderr.trim() || output.stdout.trim()).split("\n").slice(-3).join("\n");
    return refused("failed", said === "" ? CHECKOUT_FAILED : said.slice(-600));
  });

  return {
    credential,
    checkout,
    /** This computer's git identity and GitHub account, for the create form to name. */
    here: Effect.fn("AgentdWorkspaceCredentials.here")(function* () {
      const [[gitName, gitEmail], account] = yield* Effect.all([gitIdentity(), githubAccount()], {
        concurrency: "unbounded",
      });
      return { gitName, gitEmail, githubAccount: account } satisfies AgentdWorkspaceCredentialHere;
    }),
    /**
     * After an open: sets this computer's git identity and, only with the person's tick, copies its
     * GitHub sign-in, each only while Engine still lists it (so not what Console gave). A failure is
     * reported beside the open, never instead of it.
     */
    fillAfterOpen: Effect.fn("AgentdWorkspaceCredentials.fillAfterOpen")(function* (
      result: AgentdWorkspaceActionResult,
      withGithub: boolean,
    ) {
      if (result.kind !== "workspace") return result;
      const name = result.workspace.name;
      const toSet = result.toSet;
      // An Engine whose open names nothing to set is asked item by item.
      const needs = (item: AgentdWorkspaceToSet["item"], check: "git-identity" | "github-token") =>
        toSet !== undefined
          ? Effect.succeed(toSet.some((entry) => entry.item === item))
          : engine(["workspace", "check", name, check, "--json"]).pipe(
              Effect.map(
                (answer) =>
                  answer.kind === "state" &&
                  (answer.state === "not_set" || answer.state === "not_signed_in"),
              ),
            );
      const filled: Array<AgentdWorkspaceFilled> = [];
      const note = (item: AgentdWorkspaceFilled["item"], answer: AgentdWorkspaceCredential) =>
        filled.push({ item, error: answer.kind === "error" ? answer.error : null });
      if (yield* needs("git_identity", "git-identity")) {
        const [gitName, gitEmail] = yield* gitIdentity();
        if (gitName !== "" && gitEmail !== "" && !/[\r\n]/.test(gitName + gitEmail))
          note(
            "git-identity",
            yield* engine(
              ["workspace", "set", name, "git-identity", "--json"],
              `${gitName}\n${gitEmail}\n`,
            ),
          );
      }
      if (withGithub && (yield* needs("github", "github-token")))
        note("github-token", yield* copyGithub(name));
      if (filled.length === 0) return result;
      const done = new Set(filled.filter((entry) => entry.error === null).map((e) => e.item));
      const { repo } = result.workspace;
      const checkedOut =
        repo !== null && done.has("github-token") ? yield* checkout(name, repo) : null;
      return {
        ...result,
        ...(checkedOut === null
          ? {}
          : { checkout: { error: checkedOut.kind === "error" ? checkedOut.error : null } }),
        ...(toSet === undefined
          ? {}
          : {
              toSet: toSet.filter(
                (entry) =>
                  !(entry.item === "git_identity" && done.has("git-identity")) &&
                  !(entry.item === "github" && done.has("github-token")),
              ),
            }),
        filled,
      };
    }),
  };
};

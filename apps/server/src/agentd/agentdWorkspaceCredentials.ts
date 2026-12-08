import type {
  AgentdError,
  AgentdWorkspaceCredential,
  AgentdWorkspaceCredentialHere,
  AgentdWorkspaceCredentialInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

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
const CHECKED = ["ready", "not_set", "not_signed_in", "unknown"] as const;

const refused = (code: "failed" | "invalid_value", message: string) =>
  ({ kind: "error", error: { code, message } }) satisfies AgentdWorkspaceCredential;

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
  return {
    kind: "state",
    state,
    reason: state === "ready" ? null : text(check.reason),
    here: null,
  };
}

const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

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

  const here = Effect.fn("AgentdWorkspaceCredentials.here")(function* (
    item: AgentdWorkspaceCredentialInput["item"],
  ) {
    if (item === "git-identity") {
      const [gitName, gitEmail] = yield* Effect.all(
        [
          local("git", ["config", "--global", "--get", "user.name"]),
          local("git", ["config", "--global", "--get", "user.email"]),
        ],
        { concurrency: "unbounded" },
      );
      return { gitName, gitEmail, githubAccount: null } satisfies AgentdWorkspaceCredentialHere;
    }
    if (item === "github-token") {
      const login = yield* local("gh", ["api", "user", "--jq", ".login"]);
      return {
        gitName: "",
        gitEmail: "",
        githubAccount: GITHUB_LOGIN.test(login) ? login : null,
      } satisfies AgentdWorkspaceCredentialHere;
    }
    return null;
  });

  return {
    credential: Effect.fn("AgentdWorkspaceCredentials.credential")(function* ({
      name,
      item,
      action,
      value,
    }: AgentdWorkspaceCredentialInput) {
      const set = ["workspace", "set", name, item] as const;
      switch (action) {
        case "check": {
          const [answer, offer] = yield* Effect.all(
            [engine(["workspace", "check", name, item, "--json"]), here(item)],
            { concurrency: "unbounded" },
          );
          return answer.kind === "state" ? { ...answer, here: offer } : answer;
        }
        case "clear":
          return yield* engine([...set, "--clear", "--json"]);
        case "set":
          if (value === undefined || value.trim() === "")
            return refused("invalid_value", "Enter a value to save.");
          return yield* engine([...set, "--json"], `${value.replace(/\n+$/, "")}\n`);
        case "copy": {
          if (item !== "github-token") return refused("failed", FAILED);
          // Read here and piped on, so the token reaches no client, argument or log.
          const token = yield* local("gh", ["auth", "token", "--hostname", "github.com"]);
          if (token === "") return refused("failed", NO_GITHUB);
          return yield* engine([...set, "--json"], `${token}\n`);
        }
      }
    }),
  };
};

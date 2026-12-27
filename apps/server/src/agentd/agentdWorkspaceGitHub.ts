import type {
  AgentdError,
  AgentdWorkspaceCredential,
  AgentdWorkspaceCredentialInput,
  AgentdWorkspaceError,
} from "@t3tools/contracts/agentd";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import type { ProcessRunner } from "../processRunner.ts";
import { githubLogin } from "./agentdCloudGitHub.ts";
import type { WorkspaceCredentialInput } from "./agentdWorkspaceCredentials.ts";
import { execFailureOf } from "./agentdWorkspaceMachine.ts";
import type { Output } from "./agentdWorkspaces.ts";

const USER_LINE = "libraos-github ";

/**
 * GitHub's own device sign-in, inside the workspace, where its token stays. With no terminal and
 * TERM=dumb `gh` prints the one-time code and waits; at a terminal it asks for the colors first and
 * hangs. A `gh` left behind would still sign in once the code is entered, so it ends with this
 * command's stdin, which closes when Engine's connection does.
 */
const SIGN_IN = `unset GH_TOKEN GITHUB_TOKEN GH_HOST
export TERM=dumb
exec 3<&0
gh auth login --hostname github.com --git-protocol https --web --skip-ssh-key </dev/null 2>&1 &
login=$!
( while read -r _; do :; done; kill "$login" ) <&3 >/dev/null 2>&1 &
watch=$!
wait "$login"
code=$?
kill "$watch" 2>/dev/null
[ "$code" = 0 ] || exit "$code"
gh auth setup-git --hostname github.com </dev/null || exit 1
exec gh api user --jq '"${USER_LINE}" + ({id, login, name} | tojson)' </dev/null`;

const USER_CODE = /[Oo]ne-time code\b.*?\b([A-Z\d]{4}-[A-Z\d]{4})\b/;

const userOf = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      id: Schema.Number.check(Schema.isInt()),
      login: githubLogin,
      name: Schema.NullOr(Schema.String),
    }),
  ),
);

const failure = (code: AgentdWorkspaceError["code"], message: string) =>
  ({ kind: "error", error: { code, message } }) satisfies AgentdWorkspaceCredential;

const CANCELLED = failure("github_cancelled", "The GitHub sign-in was cancelled.");
const EXPIRED = failure(
  "github_code_expired",
  "The one-time code ran out before it was used. Try again for a new one.",
);

/** Why it ended with no sign-in, in fixed words: what `gh` printed holds the code. */
function problemOf(name: string, output: Output, codeShown: boolean): AgentdWorkspaceCredential {
  const said = `${output.stdout}\n${output.stderr}`;
  if (/\baccess_denied\b/.test(said))
    return failure("github_declined", "The sign-in was declined on GitHub. Try again.");
  if (/\bexpired_token\b/.test(said)) return EXPIRED;
  // `gh`'s own wait, or this server's, ran as long as the code did.
  if (codeShown && (output.code === null || /context deadline exceeded/.test(said))) return EXPIRED;
  const { code } = execFailureOf(name, "relay", output);
  switch (code) {
    case "not_found":
      return failure(code, `Workspace ${name} is no longer there. Check it under Machines.`);
    case "not_running":
      return failure(
        code,
        `Workspace ${name} isn’t running. Wake it under Machines, then try again.`,
      );
    case "unreachable":
      return failure(
        code,
        `The connection to workspace ${name} ended before the sign-in was done. Check under Machines that it is running, then try again.`,
      );
    case "engine_older":
      return failure(
        code,
        "This LibraOS Engine can’t sign a workspace in to GitHub. Update LibraOS Engine, then try again.",
      );
    default:
      return failure(
        "failed",
        `The GitHub sign-in in workspace ${name} didn’t finish. Try again in a moment.`,
      );
  }
}

/** One sign-in: `code` is its first answer, `done` its last, and `ended` ends it from outside. */
interface Attempt {
  readonly id: string;
  readonly code: Deferred.Deferred<AgentdWorkspaceCredential>;
  readonly done: Deferred.Deferred<AgentdWorkspaceCredential>;
  readonly ended: Deferred.Deferred<AgentdWorkspaceCredential>;
}

/** The workspace credentials, with GitHub's sign-in beside Engine's check and set. */
export const makeWorkspaceGitHub = Effect.fn("AgentdWorkspaceGitHub.make")(function* ({
  binary,
  runProcess,
  credential,
}: {
  readonly binary: Effect.Effect<string, AgentdError>;
  readonly runProcess: ProcessRunner["Service"]["run"];
  readonly credential: (
    input: WorkspaceCredentialInput,
  ) => Effect.Effect<AgentdWorkspaceCredential, AgentdError>;
}) {
  const scope = yield* Scope.Scope;
  const random = yield* SecureRandom.SecureRandom;
  // The latest of each workspace: a second start joins it, so two places show one code.
  const attempts = new Map<string, Attempt>();

  /** So a first commit there doesn't fail; one set already, by anyone, stays. */
  const fillIdentity = Effect.fn("AgentdWorkspaceGitHub.fillIdentity")(function* (
    name: string,
    user: { readonly id: number; readonly login: string; readonly name: string | null },
  ) {
    const item = "git-identity";
    const now = yield* credential({ name, item, action: "check" });
    if (now.kind !== "state" || now.state !== "not_set") return;
    const author = (user.name ?? "").replace(/[\p{Cc}\s<>]+/gu, " ").trim() || user.login;
    const email = `${user.id}+${user.login}@users.noreply.github.com`;
    yield* credential({ name, item, action: "set", value: `${author}\n${email}` });
  });

  const run = Effect.fn("AgentdWorkspaceGitHub.run")(function* (
    command: string,
    name: string,
    attempt: Attempt,
  ) {
    const decoder = new TextDecoder();
    let printed = "";
    let codeShown = false;
    const onStdoutChunk = (chunk: Uint8Array) => {
      if (codeShown) return;
      printed += decoder.decode(chunk, { stream: true });
      const userCode = USER_CODE.exec(printed)?.[1];
      if (userCode === undefined) return;
      codeShown = true;
      printed = "";
      Deferred.doneUnsafe(
        attempt.code,
        Effect.succeed({ kind: "gitHubCode", attempt: attempt.id, userCode }),
      );
    };
    const output = yield* runProcess({
      command,
      args: ["workspace", "exec", name, "--", "sh", "-c", SIGN_IN],
      // GitHub's codes last 15 minutes.
      timeout: "16 minutes",
      maxOutputBytes: 65_536,
      outputMode: "truncate",
      onStdoutChunk,
    }).pipe(Effect.orElseSucceed((): Output => ({ stdout: "", stderr: "", code: null })));
    const line = output.stdout.split("\n").findLast((each) => each.startsWith(USER_LINE));
    const user = userOf(line?.slice(USER_LINE.length));
    return output.code === 0 && user._tag === "Some"
      ? user.value
      : problemOf(name, output, codeShown);
  });

  const start = Effect.fn("AgentdWorkspaceGitHub.start")(function* (name: string) {
    const command = yield* binary;
    const id = yield* random.uuidV4();
    let attempt = attempts.get(name);
    if (
      attempt === undefined ||
      Deferred.isDoneUnsafe(attempt.ended) ||
      Deferred.isDoneUnsafe(attempt.done)
    ) {
      const next: Attempt = {
        id,
        code: Deferred.makeUnsafe(),
        done: Deferred.makeUnsafe(),
        ended: Deferred.makeUnsafe(),
      };
      attempts.set(name, next);
      attempt = next;
      yield* run(command, name, next).pipe(
        Effect.raceFirst(Deferred.await(next.ended)),
        Effect.flatMap((end) =>
          "kind" in end
            ? Effect.succeed<AgentdWorkspaceCredential>(end)
            : fillIdentity(name, end).pipe(
                Effect.ignore,
                Effect.as<AgentdWorkspaceCredential>({ kind: "gitHubSignedIn", login: end.login }),
              ),
        ),
        Effect.onExit((exit) => {
          const end =
            exit._tag === "Success"
              ? exit.value
              : problemOf(name, { stdout: "", stderr: "", code: 1 }, false);
          return Deferred.succeed(next.done, end).pipe(
            Effect.andThen(Deferred.succeed(next.code, end)),
          );
        }),
        Effect.ignore,
        Effect.forkIn(scope),
      );
    }
    const { code, ended } = attempt;
    return yield* Deferred.await(code).pipe(
      Effect.timeoutOrElse({
        duration: "90 seconds",
        orElse: () =>
          Deferred.succeed(
            ended,
            failure("failed", `Workspace ${name} didn’t give a one-time code in time. Try again.`),
          ).pipe(Effect.andThen(Deferred.await(code))),
      }),
    );
  });

  return Effect.fn("AgentdWorkspaceGitHub.credential")(function* (
    input: AgentdWorkspaceCredentialInput,
  ) {
    const { name, action } = input;
    if (action !== "signIn" && action !== "signInWait" && action !== "signInCancel")
      return yield* credential({ ...input, action });
    if (input.item !== "github-token")
      return failure("invalid_value", "Only GitHub is signed in to this way.");
    if (action === "signIn") return yield* start(name);
    const attempt = attempts.get(name);
    if (attempt === undefined || attempt.id !== input.attempt)
      return failure("failed", "That sign-in is over. Start it again.");
    if (action === "signInCancel") yield* Deferred.succeed(attempt.ended, CANCELLED);
    return yield* Deferred.await(attempt.done);
  });
});

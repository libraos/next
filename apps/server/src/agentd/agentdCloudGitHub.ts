import {
  AgentdCloudGitHubRefusal,
  AgentdCloudGitHubPending,
  AgentdCommandError,
  LIBRAOS_GITHUB_APP_INSTALL_URL,
  type AgentdCloudGitHubCheck,
  type AgentdCloudGitHubCheckInput,
  type AgentdCloudGitHubConnect,
  type AgentdCloudGitHubConnectInput,
  type AgentdCloudGitHubConnectResult,
  type AgentdError,
} from "@t3tools/contracts/agentd";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import type { ProcessRunner } from "../processRunner.ts";
import { agentdArgs } from "./agentdCommands.ts";

export const githubLogin = Schema.String.check(
  Schema.isPattern(/^[a-z\d](?:[a-z\d]|-[a-z\d]){0,38}(?:_[a-z\d]{3,8})?$/i),
);
const optionalLogin = Schema.optionalKey(
  Schema.NullOr(Schema.Union([Schema.Literal(""), githubLogin])),
);
const statusJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      connected: Schema.Boolean,
      github_login: optionalLogin,
      revoked: Schema.Boolean,
    }),
  ),
);
const accessJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      authorized: Schema.Boolean,
      app_installed: Schema.Boolean,
      reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
      github_login: optionalLogin,
      install_url: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
  ),
);
const pendingJson = Schema.decodeUnknownOption(Schema.fromJsonString(AgentdCloudGitHubPending));
const finalJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ state: Schema.Literal("connected"), github_login: githubLogin }),
      Schema.Struct({ state: Schema.Literals(["denied", "expired", "failed"]) }),
    ]),
  ),
);
const isRefusal = Schema.is(AgentdCloudGitHubRefusal);

function commandError(message: string) {
  return new AgentdCommandError({ message, notSetUp: false });
}

const failed = { state: "failed" } as const;
const unsupported = { state: "unsupported" } as const;
const unreadable = () => commandError("LibraOS Engine couldn’t check GitHub access.");

export const makeCloudGitHub = Effect.fn("AgentdCloudGitHub.make")(function* ({
  command,
  readOrigin,
  runProcess,
}: {
  readonly command: Effect.Effect<string | null, AgentdError>;
  readonly readOrigin: (cwd: string) => Effect.Effect<string | null | undefined>;
  readonly runProcess: ProcessRunner["Service"]["run"];
}) {
  const scope = yield* Scope.Scope;
  const random = yield* SecureRandom.SecureRandom;
  let latest: {
    readonly id: string;
    readonly first: Deferred.Deferred<AgentdCloudGitHubConnect>;
    readonly done: Deferred.Deferred<AgentdCloudGitHubConnectResult>;
  } | null = null;

  const check = Effect.fn("AgentdCloudGitHub.check")(function* ({
    cwd,
  }: AgentdCloudGitHubCheckInput): Effect.fn.Return<AgentdCloudGitHubCheck, AgentdError> {
    const engine = yield* command;
    if (engine === null) return unsupported;
    const repository = cwd === null ? null : yield* readOrigin(cwd);
    if (repository === undefined) return yield* unreadable();
    const output = yield* runProcess({
      command: engine,
      args:
        repository === null
          ? agentdArgs.cloudGitHubStatus()
          : agentdArgs.cloudGitHubAccess(repository),
      timeout: "20 seconds",
      maxOutputBytes: 16 * 1024,
    }).pipe(Effect.mapError(unreadable));
    // The Engine reports a Console without the API separately from a repository it can't find.
    if (output.code !== 0) {
      if (/^cloud github (?:status|access): github_unsupported:/m.test(output.stderr))
        return unsupported;
      return yield* unreadable();
    }
    const stdout = output.stdout.trim();
    if (repository === null) {
      const status = statusJson(stdout);
      if (status._tag === "Some") {
        const { connected, github_login, revoked } = status.value;
        const login = github_login || null;
        if (!revoked && connected && login !== null) return { state: "connected", login };
        if (revoked || !connected)
          return {
            state: revoked ? "token_revoked" : "not_connected",
            login,
            repository,
            installUrl: null,
          };
      }
    } else {
      const access = accessJson(stdout);
      if (access._tag === "Some") {
        const { authorized, app_installed, reason, github_login, install_url } = access.value;
        const login = github_login || null;
        const state = isRefusal(reason)
          ? reason
          : authorized && app_installed === false
            ? "app_not_installed"
            : null;
        if (state !== null)
          return {
            state,
            repository,
            login,
            installUrl: install_url === LIBRAOS_GITHUB_APP_INSTALL_URL ? install_url : null,
          };
        if (authorized && app_installed === true && login !== null)
          return { state: "ready", login, repository };
      }
    }
    return yield* unreadable();
  });

  const start = Effect.fn("AgentdCloudGitHub.start")(function* () {
    const engine = yield* command;
    if (engine === null)
      return yield* commandError("This Cloud Workers setup can’t connect GitHub.");
    const id = yield* random.uuidV4();
    if (latest !== null && !Deferred.isDoneUnsafe(latest.done)) {
      const pending = yield* Deferred.await(latest.first).pipe(Effect.timeoutOption("20 seconds"));
      return pending._tag === "Some" ? pending.value : failed;
    }

    const first = Deferred.makeUnsafe<AgentdCloudGitHubConnect>();
    const done = Deferred.makeUnsafe<AgentdCloudGitHubConnectResult>();
    latest = { id, first, done };
    const decoder = new TextDecoder();
    let buffered = "";
    const onStdoutChunk = (chunk: Uint8Array) => {
      if (Deferred.isDoneUnsafe(first)) return;
      const lines = (buffered + decoder.decode(chunk, { stream: true })).split("\n");
      buffered = lines.pop() ?? "";
      for (const line of lines) {
        const event = pendingJson(line);
        if (event._tag === "Some") {
          Deferred.doneUnsafe(first, Effect.succeed({ ...event.value, attempt: id }));
          break;
        }
      }
    };

    const fiber = yield* runProcess({
      command: engine,
      args: agentdArgs.cloudGitHubConnect(),
      timeout: "11 minutes",
      maxOutputBytes: 16 * 1024,
      onStdoutChunk,
    }).pipe(
      Effect.map(({ stdout }): AgentdCloudGitHubConnectResult => {
        const final = finalJson(stdout.trim().split("\n").at(-1) ?? "");
        if (final._tag === "None") return failed;
        const event = final.value;
        return event.state === "connected"
          ? { state: "connected", login: event.github_login }
          : { state: event.state };
      }),
      Effect.onExit((exit) => {
        const result = exit._tag === "Success" ? exit.value : failed;
        return Deferred.succeed(done, result).pipe(Effect.andThen(Deferred.succeed(first, result)));
      }),
      Effect.ignore,
      Effect.forkIn(scope, { startImmediately: true }),
    );
    const result = yield* Deferred.await(first).pipe(Effect.timeoutOption("20 seconds"));
    if (result._tag === "Some") return result.value;
    yield* Fiber.interrupt(fiber);
    return failed;
  });

  const wait = Effect.fn("AgentdCloudGitHub.wait")(function* ({
    attempt,
  }: AgentdCloudGitHubConnectInput) {
    return latest?.id === attempt ? yield* Deferred.await(latest.done) : failed;
  });

  return { check, start, wait };
});

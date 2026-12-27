import {
  AgentdCommandError,
  AgentdGitHubRepository,
  type AgentdCloudRepos,
  type AgentdCloudReposInput,
  type AgentdError,
} from "@t3tools/contracts/agentd";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { ProcessRunner } from "../processRunner.ts";
import { agentdArgs } from "./agentdCommands.ts";

// The repositories sent to the picker; past this many it searches through Engine instead.
const REPOS_SENT = 1000;

const reposJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      connected: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
      github_login: Schema.optionalKey(Schema.NullOr(Schema.String)),
      reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
      repos: Schema.optionalKey(
        Schema.NullOr(
          Schema.Array(
            Schema.Struct({
              full_name: Schema.String,
              private: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
            }),
          ),
        ),
      ),
      truncated: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
      install_url: Schema.optionalKey(Schema.NullOr(Schema.String)),
      settings_url: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
  ),
);
const isRepository = Schema.is(AgentdGitHubRepository);
const LOGIN = /^[a-z\d](?:[a-z\d]|-[a-z\d]){0,38}(?:_[a-z\d]{3,8})?$/i;
const isReason = Schema.is(
  Schema.Literals(["not_connected", "token_revoked", "app_not_installed"]),
);

// An Engine before `cloud repos`, or a Cloud that can't list repositories, says so in these words.
const UNSUPPORTED =
  /\b(?:github|repos)_unsupported\b|\bunknown (?:cloud )?(?:sub)?command\b|\bflag provided but not defined\b/i;

function httpsUrl(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && value.length <= 2000 ? url.href : null;
  } catch {
    return null;
  }
}

const unreadable = () =>
  new AgentdCommandError({
    message: "LibraOS Engine couldn’t list your GitHub repositories.",
    notSetUp: false,
  });

export const makeCloudRepos = ({
  command,
  runProcess,
}: {
  /** The Engine to ask; null when it has no Cloud Workers. */
  readonly command: Effect.Effect<string | null, AgentdError>;
  readonly runProcess: ProcessRunner["Service"]["run"];
}) =>
  Effect.fn("AgentdCloudRepos.list")(function* ({
    query,
  }: AgentdCloudReposInput): Effect.fn.Return<AgentdCloudRepos, AgentdError> {
    const engine = yield* command;
    if (engine === null) return { state: "unsupported" };
    const output = yield* runProcess({
      command: engine,
      args: agentdArgs.cloudRepos(query.replace(/^-+/, "")),
      timeout: "60 seconds",
      maxOutputBytes: 4 * 1024 * 1024,
    }).pipe(Effect.mapError(unreadable));
    if (output.code !== 0) {
      if (UNSUPPORTED.test(output.stderr) || UNSUPPORTED.test(output.stdout))
        return { state: "unsupported" };
      return yield* unreadable();
    }
    const parsed = reposJson(output.stdout.trim());
    if (parsed._tag === "None") return yield* unreadable();
    const answer = parsed.value;
    const reason = isReason(answer.reason)
      ? answer.reason
      : answer.connected === false
        ? "not_connected"
        : null;
    const repos = (reason === null ? (answer.repos ?? []) : [])
      .filter((repo) => isRepository(repo.full_name))
      .map((repo) => ({ fullName: repo.full_name, private: repo.private === true }));
    const login = answer.github_login ?? "";
    return {
      state: "listed",
      reason,
      login: LOGIN.test(login) ? login : null,
      repos: repos.slice(0, REPOS_SENT),
      truncated: answer.truncated === true || repos.length > REPOS_SENT,
      installUrl: httpsUrl(answer.install_url),
      settingsUrl: httpsUrl(answer.settings_url),
    };
  });

import {
  resolveSettings,
  type Settings as ClaudeSdkSettings,
} from "@anthropic-ai/claude-agent-sdk";
import { libraosGatewayOrigin } from "@t3tools/contracts/libraosGateway";
import { parseCliArgs } from "@t3tools/shared/cliArgs";
import { fromLenientJson } from "@t3tools/shared/schemaJson";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { claudeLocalSettingsDirectory } from "../provider/Drivers/ClaudeHome.ts";
import { isRelayToken, libraosRelayOrigin, relayTokenKey } from "./relayRoute.ts";
import { claudeLaunchArgParseOptions } from "../provider/Drivers/ClaudeSkills.ts";

// Which key a Claude Code process sends LibraOS Gateway. The device holds two LibraOS keys after a
// sign-in: the model key this app connected, and a Cloud Workers key the Gateway refuses (403
// key_audience_not_allowed). A key in Claude's settings env, the host's environment or an
// instance's variables could be either, or an older one, so at the Gateway the connected key wins.

/** Claude's endpoint and key variables, from its settings files' env or its process env. */
export interface ClaudeKeyVariables {
  readonly ANTHROPIC_BASE_URL?: string | undefined;
  readonly ANTHROPIC_AUTH_TOKEN?: string | undefined;
  readonly ANTHROPIC_API_KEY?: string | undefined;
}

// Claude Code reads an empty variable as unset.
const nonEmpty = (value: string | undefined) => value?.trim() || undefined;

/**
 * Whether Claude sends LibraOS Gateway its requests; settings env beats the process env. Callers
 * read the connected key only then, so another endpoint never touches the secret store.
 */
export function claudeAtLibraosGateway(
  settingsEnv: ClaudeKeyVariables,
  environment: ClaudeKeyVariables,
): boolean {
  const baseUrl = settingsEnv.ANTHROPIC_BASE_URL ?? environment.ANTHROPIC_BASE_URL;
  return URL.parse(baseUrl?.trim() ?? "")?.origin === libraosGatewayOrigin();
}

/**
 * The connected key when Claude sends LibraOS Gateway its requests, unless managed settings name a
 * key: nothing a launch sets outranks them, so Claude sends theirs.
 */
function libraosKey(
  settingsEnv: ClaudeKeyVariables,
  environment: ClaudeKeyVariables,
  connectedKey: string | undefined,
  managedEnv: ClaudeKeyVariables,
): string | undefined {
  const key = nonEmpty(connectedKey);
  const managedKey =
    nonEmpty(managedEnv.ANTHROPIC_AUTH_TOKEN) ?? nonEmpty(managedEnv.ANTHROPIC_API_KEY);
  return key !== undefined &&
    managedKey === undefined &&
    claudeAtLibraosGateway(settingsEnv, environment)
    ? key
    : undefined;
}

/**
 * The key Claude Code sends its endpoint: at LibraOS Gateway the key this app connected, whatever
 * else names one; elsewhere, or with none connected, its own, in the order Claude reads it.
 */
export function claudeEndpointKey(
  settingsEnv: ClaudeKeyVariables,
  environment: ClaudeKeyVariables,
  connectedKey: string | undefined,
  managedEnv: ClaudeKeyVariables = {},
): string | undefined {
  return (
    libraosKey(settingsEnv, environment, connectedKey, managedEnv) ??
    nonEmpty(settingsEnv.ANTHROPIC_AUTH_TOKEN) ??
    nonEmpty(settingsEnv.ANTHROPIC_API_KEY) ??
    nonEmpty(environment.ANTHROPIC_AUTH_TOKEN) ??
    nonEmpty(environment.ANTHROPIC_API_KEY)
  );
}

/** The process env and flag-settings env a Claude launch gets. */
export interface ClaudeLaunchKey {
  readonly environment: NodeJS.ProcessEnv;
  readonly settingsEnv: Readonly<Record<string, string>> | undefined;
}

// A key a process env sets beside the Gateway's address, as a signed-in Gateway agent's is, was
// given for the Gateway alone.
function withoutGatewayKeys(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (!claudeAtLibraosGateway({}, environment)) return environment;
  const { ANTHROPIC_AUTH_TOKEN: _token, ANTHROPIC_API_KEY: _key, ...rest } = environment;
  return rest;
}

/**
 * Makes a Claude Code process at LibraOS Gateway send the connected key: in its env, minus the
 * Bearer ANTHROPIC_AUTH_TOKEN, and in flag-settings env when a settings file names another key.
 * Callers pass flag settings that carry the key as a private file, off the process list. Settings
 * that send Claude elsewhere get no key its process env holds for the Gateway.
 */
export function withLibraosClaudeKey(
  settingsEnv: ClaudeKeyVariables,
  environment: NodeJS.ProcessEnv,
  connectedKey: string | undefined,
  managedEnv: ClaudeKeyVariables = {},
): ClaudeLaunchKey {
  if (!claudeAtLibraosGateway(settingsEnv, environment)) {
    return { environment: withoutGatewayKeys(environment), settingsEnv: undefined };
  }
  const key = libraosKey(settingsEnv, environment, connectedKey, managedEnv);
  if (key === undefined) return { environment, settingsEnv: undefined };
  const { ANTHROPIC_AUTH_TOKEN: _token, ...rest } = environment;
  // A relay token goes to the relay (libraosModelRelay.ts), which sends the Gateway the key.
  const relay = isRelayToken(key) ? libraosRelayOrigin() : null;
  const route = relay === null ? {} : { ANTHROPIC_BASE_URL: relay };
  const settingsNameAnother =
    nonEmpty(settingsEnv.ANTHROPIC_AUTH_TOKEN) !== undefined ||
    (nonEmpty(settingsEnv.ANTHROPIC_API_KEY) ?? key) !== key ||
    (relay !== null && nonEmpty(settingsEnv.ANTHROPIC_BASE_URL) !== undefined);
  return {
    environment: { ...rest, ANTHROPIC_API_KEY: key, ...route },
    settingsEnv: settingsNameAnother
      ? { ANTHROPIC_AUTH_TOKEN: "", ANTHROPIC_API_KEY: key, ...route }
      : undefined,
  };
}

const KEY_VARIABLES = ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"] as const;

// Only the variables a tier sets, so a lower tier's value survives a merge.
function keyVariablesOf(env: unknown): ClaudeKeyVariables {
  if (!Predicate.isObject(env)) return {};
  return Object.fromEntries(
    KEY_VARIABLES.flatMap((name) => {
      const value: unknown = Reflect.get(env, name);
      return Predicate.isString(value) ? [[name, value]] : [];
    }),
  );
}

class ClaudeManagedSettingsError extends Schema.TaggedError<ClaudeManagedSettingsError>()(
  "ClaudeManagedSettingsError",
  { cause: Schema.Defect() },
) {}

const decodeSettingsFile = Schema.decodeUnknownEffect(
  fromLenientJson(Schema.Record(Schema.String, Schema.Unknown)),
);

/** Claude's settings env, with its managed (policy) tier, which no launch can override, apart. */
export interface ClaudeKeySettings {
  readonly settingsEnv: ClaudeKeyVariables;
  readonly managedEnv: ClaudeKeyVariables;
}

/** The settings files `--setting-sources` picks from. */
export type ClaudeSettingSource = "user" | "project" | "local";

export const CLAUDE_SETTING_SOURCES: ReadonlyArray<ClaudeSettingSource> = [
  "user",
  "project",
  "local",
];

const isClaudeSettingSource = (source: string): source is ClaudeSettingSource =>
  CLAUDE_SETTING_SOURCES.some((known) => known === source);

/**
 * The settings files a launch reads, from its `--setting-sources` as Claude parses it: all without
 * the flag, none for "", and undefined for a value Claude refuses to start with.
 */
export function claudeLaunchSettingSources(
  launchArgs: string | undefined,
): ReadonlyArray<ClaudeSettingSource> | undefined {
  const value = parseCliArgs(launchArgs ?? "", claudeLaunchArgParseOptions).flags[
    "setting-sources"
  ];
  if (value === undefined) return CLAUDE_SETTING_SOURCES;
  if (value === null) return undefined;
  if (value === "") return [];
  const sources = value.split(",").map((source) => source.trim());
  return sources.every(isClaudeSettingSource) ? sources : undefined;
}

/**
 * Claude's endpoint and key variables from the settings files a launch reads, in its precedence:
 * managed over flag (`--settings`) over local over project over user. None when the managed tier
 * is unreadable, runs a policy helper, or caches an endpoint or key Claude may replace at startup.
 */
export const readClaudeKeySettings = Effect.fn("readClaudeKeySettings")(function* (input: {
  /** The Claude home the process uses (CLAUDE_CONFIG_DIR, resolved from the launch's directory). */
  readonly homePath: string;
  readonly cwd: string | null;
  readonly flagSettings: { readonly env?: unknown } | undefined;
  /** The files the launch reads (`--setting-sources`); an investigation reads none. */
  readonly settingSources: ReadonlyArray<ClaudeSettingSource>;
}): Effect.fn.Return<ClaudeKeySettings | undefined, never, FileSystem.FileSystem | Path.Path> {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const readSettings = (filePath: string) =>
    fileSystem.readFileString(filePath).pipe(
      Effect.flatMap(decodeSettingsFile),
      Effect.orElseSucceed(() => undefined),
    );
  // The SDK reads managed files, MDM and drop-ins as the CLI does, but not this home's remote cache.
  const remote = yield* readSettings(path.join(input.homePath, "remote-settings.json"));
  // Claude holds back the cache's endpoint and keys until its server confirms them, which can
  // answer with others; the SDK would take them as that answer.
  if (Object.keys(keyVariablesOf(remote?.env)).length > 0) return undefined;
  const managed = yield* Effect.tryPromise({
    try: () =>
      resolveSettings({
        settingSources: [],
        ...(remote === undefined ? {} : { serverManagedSettings: remote as ClaudeSdkSettings }),
      }),
    catch: (cause) => new ClaudeManagedSettingsError({ cause }),
  }).pipe(Effect.option);
  // The SDK does not run a policy helper, whose output Claude puts above everything read here.
  if (Option.isNone(managed) || managed.value.effective.policyHelper !== undefined) {
    return undefined;
  }
  const managedEnv = keyVariablesOf(managed.value.effective.env);
  const reads = (source: ClaudeSettingSource) => input.settingSources.includes(source);
  // The files and order of ClaudeAdapterV2's settingsFilesByPrecedence, lowest first.
  const localDirectory =
    input.cwd === null || !reads("local")
      ? undefined
      : yield* claudeLocalSettingsDirectory(input.cwd);
  const files = [
    ...(reads("user") ? [path.join(input.homePath, "settings.json")] : []),
    ...(input.cwd === null || !reads("project")
      ? []
      : [path.join(input.cwd, ".claude", "settings.json")]),
    ...(input.cwd === null || localDirectory === undefined
      ? []
      : [
          ...(localDirectory === input.cwd
            ? []
            : [path.join(input.cwd, ".claude", "settings.local.json")]),
          path.join(localDirectory, ".claude", "settings.local.json"),
        ]),
  ];
  const fileEnv: ClaudeKeyVariables = {};
  for (const file of files) {
    Object.assign(fileEnv, keyVariablesOf((yield* readSettings(file))?.env));
  }
  return {
    settingsEnv: { ...fileEnv, ...keyVariablesOf(input.flagSettings?.env), ...managedEnv },
    managedEnv,
  };
});

/**
 * What a Claude launch sends, from the settings it loads: at LibraOS Gateway the connected key,
 * read only then; elsewhere, or on a route those settings leave unread (undefined), no key its
 * process env holds for the Gateway.
 */
export const withClaudeLaunchKey = Effect.fn("withClaudeLaunchKey")(function* (
  keySettings: ClaudeKeySettings | undefined,
  environment: NodeJS.ProcessEnv,
  connectedKey: Effect.Effect<string | undefined>,
): Effect.fn.Return<ClaudeLaunchKey> {
  if (keySettings === undefined) {
    return { environment: withoutGatewayKeys(environment), settingsEnv: undefined };
  }
  const { settingsEnv, managedEnv } = keySettings;
  const connected = claudeAtLibraosGateway(settingsEnv, environment)
    ? yield* connectedKey
    : undefined;
  // Nothing a launch sets moves an endpoint the managed tier names, so that Claude gets the key.
  const key =
    isRelayToken(connected) && nonEmpty(managedEnv.ANTHROPIC_BASE_URL) !== undefined
      ? yield* relayTokenKey(connected)
      : connected;
  return withLibraosClaudeKey(settingsEnv, environment, key, managedEnv);
});

/**
 * The key a launch withClaudeLaunchKey shaped sends its endpoint, so the picker asks the Gateway
 * with the key chat sends. None on a route its settings leave unread: the launch sends the Gateway
 * no key of this app's there.
 */
export function claudeLaunchEndpointKey(
  keySettings: ClaudeKeySettings | undefined,
  launch: ClaudeLaunchKey,
): string | undefined {
  if (keySettings === undefined) return undefined;
  return claudeEndpointKey(
    { ...keySettings.settingsEnv, ...launch.settingsEnv },
    launch.environment,
    undefined,
  );
}

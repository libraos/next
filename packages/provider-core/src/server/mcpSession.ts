import type {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ResolvedMcpServer,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

/**
 * Sent by MCP clients that cannot defer tools themselves. `"deferred"` lists a core set plus
 * `tool_search` (for clients that reload on `notifications/tools/list_changed`); `"deferred-proxy"`
 * keeps a fixed core set plus `tool_search` (with schemas) and `tool_call` (for clients that
 * freeze their toolbox per turn).
 */
export const MCP_TOOL_EXPOSURE_HEADER = "t3-tool-exposure";
/** Sent on Codex's direct-only MCP registration so `tools/list` returns only its direct pair. */
export const MCP_DIRECT_TOOLS_HEADER = "t3-direct-tools";
export const CODEX_DIRECT_ONLY_T3_TOOLS = ["thread_wait", "delegate_task"] as const;
export const CODEX_DIRECT_ONLY_T3_TOOL_SET: ReadonlySet<string> = new Set(
  CODEX_DIRECT_ONLY_T3_TOOLS,
);

export type McpToolExposureMode = "deferred" | "deferred-proxy";

export function parseMcpToolExposureMode(
  value: string | undefined,
): McpToolExposureMode | undefined {
  const trimmed = value?.trim();
  return trimmed === "deferred" || trimmed === "deferred-proxy" ? trimmed : undefined;
}

/**
 * The user's tools for one thread, resolved from settings and the thread's overrides when the
 * session is prepared. Adapters add the servers next to `t3-code` and hide
 * the skills where their provider can.
 */
export interface McpProviderSessionTools {
  /** Enabled servers with secrets materialized, sorted by name. */
  readonly servers: ReadonlyArray<ResolvedMcpServer>;
  /** Skill names hidden from the agent, sorted. */
  readonly disabledSkills: ReadonlyArray<string>;
  /** Servers of the agent's own config the session skips, sorted; absent means none. */
  readonly disabledAgentMcpServers?: ReadonlyArray<string>;
  /**
   * Changes whenever `servers` or `disabledSkills` do, without exposing a
   * secret. Adapters compare it to decide when a live process is stale.
   */
  readonly fingerprint: string;
}

export const EMPTY_MCP_PROVIDER_SESSION_TOOLS: McpProviderSessionTools = {
  servers: [],
  disabledSkills: [],
  fingerprint: "",
};

export interface McpProviderSessionConfig {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly subagent?: boolean;
  readonly providerSessionId: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly endpoint: string;
  readonly authorizationHeader: string;
  /** Omit preview_* instructions when the user withholds agent browser access. */
  readonly browserToolsAvailable: boolean;
  readonly capabilities?: ReadonlySet<string>;
  readonly agentDeviceEnvironment?: Readonly<Record<string, string>>;
  /** True while a delegated task this thread started will wake it with its result. */
  readonly hasPendingWake?: Effect.Effect<boolean>;
  /** The user's servers and skill switches; absent means none. */
  readonly tools?: McpProviderSessionTools;
  readonly mcpProject?:
    | { readonly id: ProjectId; readonly servers: ReadonlySet<string> }
    | undefined;
  /**
   * Labs MCP gateway: whether T3 must sign this routed server in again before it can serve it.
   * Only then should Settings offer sign-in for a failed startup.
   */
  readonly gatewaySignInRequired?: (server: string) => Effect.Effect<boolean>;
  /** Servers that plugins on in the thread's project add, by name; read at each launch. */
  readonly pluginMcpServers?: Effect.Effect<Readonly<Record<string, PluginMcpServer>>>;
  /** Connected gateways' MCP servers on in the thread's project, by name; read at each launch. */
  readonly gatewayMcpServers?: Effect.Effect<Readonly<Record<string, McpHttpServer>>>;
  /** Claude plugin folders on in the thread's project, which Claude loads itself; read at each launch. */
  readonly claudePlugins?: Effect.Effect<ReadonlyArray<ClaudePluginFolder>>;
  /** Plugin skills, for an agent that loads skill folders itself (Codex); read at each launch. */
  readonly pluginSkills?: Effect.Effect<PluginSkills>;
}

export interface PluginSkills {
  /** The `skills` folder of every installed plugin, the same for every project. */
  readonly roots: ReadonlyArray<string>;
  /** The SKILL.md files in `roots` of the plugins not on in the thread's project. */
  readonly off: ReadonlyArray<string>;
}

export interface ClaudePluginFolder {
  readonly path: string;
  /** The plugin's name in its `plugin.json`. */
  readonly name: string;
  /** Its userConfig options' values; a secret one is the path of the file holding it. */
  readonly options: Readonly<Record<string, string>>;
  /** Its servers that arrive in `pluginMcpServers`, which Claude must not start a second time. */
  readonly ownServers: ReadonlyArray<string>;
}

export interface McpStdioServer {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string>>;
}

export interface McpHttpServer {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

export type PluginMcpServer = McpStdioServer | McpHttpServer;

/** What a launch gives an agent that is handed servers (Codex, OpenCode); a plugin's server keeps its name. */
export function launchMcpServers(
  config: McpProviderSessionConfig | undefined,
): Effect.Effect<Readonly<Record<string, PluginMcpServer>>> {
  return Effect.all([
    config?.gatewayMcpServers ?? Effect.succeed({}),
    config?.pluginMcpServers ?? Effect.succeed({}),
  ]).pipe(Effect.map(([gateways, plugins]) => ({ ...gateways, ...plugins })));
}

export function withAgentDeviceEnvironment(
  base: NodeJS.ProcessEnv,
  config: Pick<McpProviderSessionConfig, "agentDeviceEnvironment"> | undefined,
): NodeJS.ProcessEnv {
  const extra = config?.agentDeviceEnvironment;
  if (!extra) return base;
  const separator = extra.PATH_SEPARATOR ?? ":";
  const basePath = base.PATH ?? base.Path;
  const { PATH: shimDir, PATH_SEPARATOR: _separator, ...rest } = extra;
  return {
    ...base,
    ...rest,
    ...(shimDir ? { PATH: basePath ? `${shimDir}${separator}${basePath}` : shimDir } : {}),
  };
}

import * as Schema from "effect/Schema";

import { ProjectId } from "./baseSchemas.ts";
import { McpSignInAttempt } from "./provider.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

// Customize: the agents' own connectors (MCP servers) and skills, read from and written to each
// agent's own configuration. The app keeps no copy; Claude Code and Codex can change; others are listed as unsupported.

/** Where a connector is declared, which decides who may change it. */
export const AgentdConnectorScope = Schema.Literals([
  /** The agent's user configuration (Claude: ~/.claude.json; Codex: ~/.codex/config.toml). */
  "user",
  /** Claude: the project's entry in ~/.claude.json, for this person only. */
  "local",
  /** The project's own file (Claude: .mcp.json; Codex: .codex/config.toml in the project). */
  "project",
  /** A plugin the agent installed itself. */
  "plugin",
  /** A LibraOS Next plugin; changed on the Plugins pane. */
  "agentdPlugin",
  /** An administrator's managed configuration. */
  "managed",
  /** A connected gateway's server, given to every thread unless switched off here. */
  "gateway",
  /** LibraOS Next's own server (Settings → Tools), given to every agent's threads. */
  "app",
]);
export type AgentdConnectorScope = typeof AgentdConnectorScope.Type;

/** none: cannot be switched here; project: only for the chosen project; user: for every project. */
export const AgentdCustomizeToggle = Schema.Literals(["none", "project", "user"]);
export type AgentdCustomizeToggle = typeof AgentdCustomizeToggle.Type;

/**
 * An http connector's sign-in as LibraOS Next sees it. signedIn: it holds the sign-in; noSignIn:
 * it answers and needs none; needsSignIn: it offers OAuth and nobody signed in; error: no answer.
 */
export const AgentdConnectorSignIn = Schema.Literals([
  "signedIn",
  "noSignIn",
  "needsSignIn",
  "error",
]);
export type AgentdConnectorSignIn = typeof AgentdConnectorSignIn.Type;

export const AgentdConnectorReach = Schema.Literals(["libraosNext", "agent"]);
export type AgentdConnectorReach = typeof AgentdConnectorReach.Type;

/** A connector as listed: the names of its environment variables and headers, never their values. */
export const AgentdConnector = Schema.Struct({
  name: Schema.String,
  transport: Schema.Literals(["stdio", "http", "sse"]),
  command: Schema.optionalKey(Schema.String),
  args: Schema.optionalKey(Schema.Array(Schema.String)),
  url: Schema.optionalKey(Schema.String),
  envNames: Schema.Array(Schema.String),
  headerNames: Schema.Array(Schema.String),
  scope: AgentdConnectorScope,
  /** The file it is declared in, as a path on the server. */
  file: Schema.optionalKey(Schema.String),
  /** With scope plugin or agentdPlugin: the plugin's name. */
  plugin: Schema.optionalKey(Schema.String),
  /** With scope gateway: the gateway's name. */
  gateway: Schema.optionalKey(Schema.String),
  enabled: Schema.Boolean,
  toggle: AgentdCustomizeToggle,
  /** Added by the person (user or local scope), so Remove is offered. */
  removable: Schema.Boolean,
  /** Why it cannot be used or switched, such as an entry the agent cannot read. */
  problem: Schema.optionalKey(Schema.String),
  /** Absent when it isn't known, such as for a command server. */
  signIn: Schema.optionalKey(AgentdConnectorSignIn),
  /** Why Connect isn't offered for it here. */
  connectReason: Schema.optionalKey(Schema.String),
  /**
   * For an enabled app HTTP server with a known address: how a new agent session reaches it. libraosNext:
   * through LibraOS Next's local gateway with its sign-in; agent: directly, as configured.
   */
  reach: Schema.optionalKey(AgentdConnectorReach),
});
export type AgentdConnector = typeof AgentdConnector.Type;

/** One agent instance's connectors, or why it has none to show. */
export const AgentdCustomizeAgentConnectors = Schema.Struct({
  instanceId: ProviderInstanceId,
  supported: Schema.Boolean,
  /** When not supported, or when its configuration could not be read: why. */
  reason: Schema.optionalKey(Schema.String),
  connectors: Schema.Array(AgentdConnector),
});
export type AgentdCustomizeAgentConnectors = typeof AgentdCustomizeAgentConnectors.Type;

export const AgentdConnectorsListInput = Schema.Struct({
  /** The project whose project and local connectors are listed; none lists user ones only. */
  projectId: Schema.optionalKey(ProjectId),
});
export type AgentdConnectorsListInput = typeof AgentdConnectorsListInput.Type;

export const AgentdConnectors = Schema.Struct({
  agents: Schema.Array(AgentdCustomizeAgentConnectors),
  /** LibraOS Next's own servers, given to every agent; it signs them in itself. */
  app: Schema.optionalKey(
    Schema.Struct({
      /**
       * Labs → MCP gateway. Off, a server connected here still reaches agents through LibraOS
       * Next; on, LibraOS Next also signs in to the rest from a thread's card.
       */
      gatewayEnabled: Schema.Boolean,
      connectors: Schema.Array(AgentdConnector),
    }),
  ),
});
export type AgentdConnectors = typeof AgentdConnectors.Type;

export const AgentdConnectorRef = Schema.Struct({
  /** The agent whose row it is; not with scope app, which every agent gets. */
  instanceId: Schema.optionalKey(ProviderInstanceId),
  name: Schema.String,
  scope: AgentdConnectorScope,
  projectId: Schema.optionalKey(ProjectId),
});
export type AgentdConnectorRef = typeof AgentdConnectorRef.Type;

export const AgentdConnectorSetEnabledInput = Schema.Struct({
  ...AgentdConnectorRef.fields,
  enabled: Schema.Boolean,
});
export type AgentdConnectorSetEnabledInput = typeof AgentdConnectorSetEnabledInput.Type;

/** What the person typed; values are written to the agent's configuration once and never sent back. */
export const AgentdConnectorServer = Schema.Union([
  Schema.Struct({
    transport: Schema.Literal("stdio"),
    command: Schema.String,
    args: Schema.Array(Schema.String),
    env: Schema.Record(Schema.String, Schema.String),
  }),
  Schema.Struct({
    transport: Schema.Literal("http"),
    url: Schema.String,
    headers: Schema.Record(Schema.String, Schema.String),
  }),
]);
export type AgentdConnectorServer = typeof AgentdConnectorServer.Type;

export const AgentdConnectorAddInput = Schema.Struct({
  /** The agent whose configuration it is written to; not with scope app. */
  instanceId: Schema.optionalKey(ProviderInstanceId),
  name: Schema.String,
  /** user: every project; local: Claude only, the chosen project only; app: LibraOS Next's own. */
  scope: Schema.Literals(["user", "local", "app"]),
  projectId: Schema.optionalKey(ProjectId),
  server: AgentdConnectorServer,
});
export type AgentdConnectorAddInput = typeof AgentdConnectorAddInput.Type;

export const AgentdConnectorProbeInput = Schema.Struct({ url: Schema.String });
export type AgentdConnectorProbeInput = typeof AgentdConnectorProbeInput.Type;

/** oauth: the server signs in with the service (MCP authorization); none: it answers without. */
export const AgentdConnectorProbe = Schema.Struct({
  signIn: Schema.Literals(["oauth", "none", "unreachable"]),
});
export type AgentdConnectorProbe = typeof AgentdConnectorProbe.Type;

/** One of LibraOS Next's own servers, by name. */
export const AgentdConnectorConnectInput = Schema.Struct({
  name: Schema.String,
  projectId: Schema.optionalKey(ProjectId),
});
export type AgentdConnectorConnectInput = typeof AgentdConnectorConnectInput.Type;

export const AgentdConnectorConnectStarted = Schema.Struct({
  authorizationUrl: Schema.String,
  ...McpSignInAttempt,
});
export type AgentdConnectorConnectStarted = typeof AgentdConnectorConnectStarted.Type;

export const AgentdConnectorConnectCompleteInput = Schema.Struct({
  ...AgentdConnectorConnectInput.fields,
  /** The address the browser was sent to after approving, usually a localhost page. */
  callbackUrl: Schema.String.check(Schema.isMaxLength(16_384)),
});
export type AgentdConnectorConnectCompleteInput = typeof AgentdConnectorConnectCompleteInput.Type;

export const AgentdSkillRef = Schema.Struct({
  instanceId: ProviderInstanceId,
  /** The SKILL.md path the provider's skill list gave. */
  path: Schema.String,
  projectId: Schema.optionalKey(ProjectId),
});
export type AgentdSkillRef = typeof AgentdSkillRef.Type;

export const AgentdSkillSetEnabledInput = Schema.Struct({
  ...AgentdSkillRef.fields,
  enabled: Schema.Boolean,
});
export type AgentdSkillSetEnabledInput = typeof AgentdSkillSetEnabledInput.Type;

export const AgentdSkillDetail = Schema.Struct({
  path: Schema.String,
  /** The SKILL.md text, cut at a size limit. */
  body: Schema.String,
  truncated: Schema.Boolean,
  toggle: AgentdCustomizeToggle,
  /** The file a switch writes, or the one that decides it when the switch is locked. */
  settingsFile: Schema.optionalKey(Schema.String),
  /** With toggle none: why, such as a plugin's skill that follows its plugin. */
  lockedReason: Schema.optionalKey(Schema.String),
});
export type AgentdSkillDetail = typeof AgentdSkillDetail.Type;

export const AgentdCustomizeErrorReason = Schema.Literals([
  "unsupported",
  "notFound",
  "invalid",
  "locked",
  /** The file changed while it was being written; the person tries again. */
  "changed",
  "failed",
]);
export type AgentdCustomizeErrorReason = typeof AgentdCustomizeErrorReason.Type;

export class AgentdCustomizeError extends Schema.TaggedError<AgentdCustomizeError>()(
  "AgentdCustomizeError",
  { reason: AgentdCustomizeErrorReason, message: Schema.String },
) {}

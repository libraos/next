import {
  McpServerName,
  type McpServerConfig,
  type ResolvedMcpServer,
} from "@t3tools/contracts/agentTools";
import {
  type AgentdConnector,
  type AgentdConnectorAddInput,
  type AgentdConnectorConnectCompleteInput,
  type AgentdConnectorConnectInput,
  type AgentdConnectorConnectStarted,
  type AgentdConnectorProbe,
  type AgentdConnectorProbeInput,
  type AgentdConnectorRef,
  type AgentdConnectors,
  type AgentdConnectorSetEnabledInput,
  type AgentdConnectorsListInput,
  type AgentdCustomizeAgentConnectors,
  AgentdCustomizeError,
  type AgentdCustomizeErrorReason,
  type AgentdConnectorSignIn,
} from "@t3tools/contracts/agentdCustomize";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import { managedCapabilityDenial } from "@t3tools/contracts/managedPolicy";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  ClaudeSettings,
  CodexSettings,
  resolveProviderInstanceEnabled,
  type ServerSettings as ServerSettingsValue,
} from "@t3tools/contracts/settings";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";

import * as McpClientOAuth from "../mcp/McpClientOAuth.ts";
import * as McpGateway from "../mcp/McpGateway.ts";
import { parseCredentialDestination } from "../mcp/mcpUpstreamDestination.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import { resolveCodexLaunchArgs } from "../provider/codexLaunchArgs.ts";
import { withCodexAppServerClient } from "../provider/CodexProvider.ts";
import {
  makeClaudeEnvironment,
  mergeClaudeProcessEnvironment,
  resolveClaudeHomePath,
} from "../provider/Drivers/ClaudeHome.ts";
import { resolveCodexHomeLayout } from "../provider/Drivers/CodexHomeLayout.ts";
import { deriveProviderInstanceConfigMap } from "../provider/ProviderInstanceRegistryHydration.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  type ClaudeInstance,
  type ClaudeProject,
  makeClaudeConnectors,
} from "./agentConfigs/claudeConnectors.ts";
import { type CodexConfigApi, makeCodexConnectors } from "./agentConfigs/codexConnectors.ts";
import { makeConfigFiles } from "./agentConfigs/configFileWrite.ts";
import * as AgentdPlugins from "./AgentdPlugins.ts";
import * as GatewayMcp from "./GatewayMcp.ts";
import { projectFolder, resolveClaudeConfigFile, trustKey } from "./claudeTrust.ts";

/** The agents' own connectors (MCP servers), read from and written to each agent's configuration. */
export class AgentdConnectorsService extends Context.Service<
  AgentdConnectorsService,
  {
    readonly list: (
      input: AgentdConnectorsListInput,
    ) => Effect.Effect<AgentdConnectors, AgentdCustomizeError>;
    readonly setEnabled: (
      input: AgentdConnectorSetEnabledInput,
    ) => Effect.Effect<AgentdConnectors, AgentdCustomizeError>;
    readonly add: (
      input: AgentdConnectorAddInput,
    ) => Effect.Effect<AgentdConnectors, AgentdCustomizeError>;
    readonly remove: (
      input: AgentdConnectorRef,
    ) => Effect.Effect<AgentdConnectors, AgentdCustomizeError>;
    /** Whether an http server signs in with the service, read from its OAuth metadata. */
    readonly probe: (
      input: AgentdConnectorProbeInput,
    ) => Effect.Effect<AgentdConnectorProbe, AgentdCustomizeError>;
    /** Starts LibraOS Next's own sign-in to one of its servers (Settings → Tools' sign-in). */
    readonly connectStart: (
      input: AgentdConnectorConnectInput,
    ) => Effect.Effect<AgentdConnectorConnectStarted, AgentdCustomizeError>;
    readonly connectComplete: (
      input: AgentdConnectorConnectCompleteInput,
    ) => Effect.Effect<AgentdConnectors, AgentdCustomizeError>;
    /** Forgets that sign-in; agents routed to the server are asked to sign in again. */
    readonly disconnect: (
      input: AgentdConnectorConnectInput,
    ) => Effect.Effect<AgentdConnectors, AgentdCustomizeError>;
  }
>()("t3/agentd/AgentdConnectors/AgentdConnectorsService") {}

interface CodexInstance {
  readonly binaryPath: string;
  /** The person's own CODEX_HOME, also behind a shadow home, so writes reach their config.toml. */
  readonly homePath: string;
  readonly launchArgs: string;
  readonly environment: NodeJS.ProcessEnv;
}

type Instance =
  | { readonly kind: "claude"; readonly id: ProviderInstanceId; readonly claude: ClaudeInstance }
  | { readonly kind: "codex"; readonly id: ProviderInstanceId; readonly codex: CodexInstance }
  | { readonly kind: "other"; readonly id: ProviderInstanceId; readonly driver: string };

const decodeClaudeSettings = Schema.decodeUnknownOption(ClaudeSettings);
const decodeCodexSettings = Schema.decodeUnknownOption(CodexSettings);

// Claude and Codex accept other names, but these survive both CLIs, TOML keys and Codex's dotted paths.
const CONNECTOR_NAME = /^[A-Za-z0-9_-]{1,64}$/;

const refuse = (reason: AgentdCustomizeErrorReason, message: string) =>
  new AgentdCustomizeError({ reason, message });

const unsupportedConnectorReason = (driver: string) =>
  driver === "pi"
    ? "Pi connectors use the pi-mcp extension, which this editor does not configure. Manage them in pi-mcp. LibraOS Engine supplies its Pi workers’ MCP configuration for each run."
    : driver === "opencode"
      ? "This editor supports native connector configuration for Claude Code and Codex only. Manage opencode connectors in opencode’s own configuration."
      : `This app can’t read or change ${driver} connectors yet; only Claude Code’s and Codex’s.`;

/** A Next plugin's server as a row of an agent that receives it; the Plugins pane changes it. */
const pluginRow = (connector: AgentdPlugins.PluginConnector): AgentdConnector => {
  const { server } = connector;
  return {
    name: connector.name,
    ...("command" in server
      ? {
          transport: "stdio" as const,
          command: server.command,
          args: server.args ?? [],
          envNames: Object.keys(server.env ?? {}).toSorted(),
          headerNames: [],
        }
      : {
          transport: server.type,
          url: server.url,
          envNames: [],
          headerNames: Object.keys(server.headers ?? {}).toSorted(),
        }),
    scope: "agentdPlugin",
    plugin: connector.plugin,
    enabled: true,
    toggle: "none",
    removable: false,
  };
};

/** A connected gateway's server as a row of every agent that receives it; one switch for all of them. */
const gatewayRow = (
  connector: GatewayMcp.GatewayMcpConnector,
  projectId: ProjectId | undefined,
): AgentdConnector => ({
  name: connector.name,
  transport: "http",
  url: connector.url,
  envNames: [],
  headerNames: connector.hasKey ? ["Authorization"] : [],
  scope: "gateway",
  gateway: connector.gateway,
  enabled: connector.enabled,
  toggle: projectId === undefined ? "user" : "project",
  removable: false,
});

/** How long a server may take to say whether it signs in before its row shows an error. */
const SIGN_IN_STATUS_WAIT = Duration.seconds(10);

const isMcpServerName = Schema.is(McpServerName);

/** Values typed once go to the secret store, as Settings → Tools saves them. */
const appServerConfig = (server: AgentdConnectorAddInput["server"]): McpServerConfig => {
  const variables = (record: Readonly<Record<string, string>>) =>
    Object.entries(record).map(([name, value]) => ({ name, value, sensitive: true }));
  return {
    enabled: true,
    transport:
      server.transport === "stdio"
        ? {
            type: "stdio",
            command: server.command.trim(),
            args: server.args,
            env: variables(server.env),
          }
        : { type: "http", url: server.url.trim(), headers: variables(server.headers) },
  };
};

// The agents whose threads get a gateway's server (ProviderSessionManager's gatewayMcpServers).
const GATEWAY_MCP_DRIVERS = new Set(["claudeAgent", "codex", "opencode"]);

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const plugins = yield* AgentdPlugins.AgentdPluginsService;
  const gatewayMcp = yield* Effect.serviceOption(GatewayMcp.GatewayMcpService);
  // Upstream's MCP sign-in: tokens stay in the secret store and reach agents through its gateway.
  const oauth = yield* Effect.serviceOption(McpClientOAuth.McpClientOAuth);
  const mcpGateway = yield* Effect.serviceOption(McpGateway.McpGateway);
  const platform = yield* HostProcess.Platform;
  const home = yield* HostProcess.HomeDirectory;
  const hostEnvironment = yield* HostProcess.Environment;
  const files = makeConfigFiles({ fs, path, platform });
  const claude = makeClaudeConnectors({ fs, path, files, runner });
  const codex = makeCodexConnectors(path);
  const managedDir =
    platform === "darwin"
      ? "/Library/Application Support/ClaudeCode"
      : platform === "win32"
        ? hostEnvironment.ProgramFiles && path.join(hostEnvironment.ProgramFiles, "ClaudeCode")
        : "/etc/claude-code";

  const claudeInstance = Effect.fnUntraced(function* (
    config: ClaudeSettings,
    environment: Parameters<typeof mergeProviderInstanceEnvironment>[0],
  ) {
    const merged = yield* mergeClaudeProcessEnvironment(config, environment, hostEnvironment);
    const claudeEnvironment = yield* makeClaudeEnvironment(config, merged);
    // The runner adds the host env back under the given one; keys left out stay unset.
    const unset = Object.fromEntries(Object.keys(hostEnvironment).map((key) => [key, undefined]));
    return {
      binaryPath: expandHomePath(config.binaryPath, home),
      configDir: yield* resolveClaudeHomePath(config, claudeEnvironment),
      configFile: yield* resolveClaudeConfigFile(fs, path, claudeEnvironment, home),
      managedDir,
      environment: { ...unset, ...claudeEnvironment },
    } satisfies ClaudeInstance;
  });

  const codexInstance = Effect.fnUntraced(function* (
    config: CodexSettings,
    environment: Parameters<typeof mergeProviderInstanceEnvironment>[0],
  ) {
    const processEnvironment = yield* mergeProviderInstanceEnvironment(
      environment,
      hostEnvironment,
    );
    const environmentHome = processEnvironment.CODEX_HOME?.trim();
    const layout = yield* resolveCodexHomeLayout(
      !config.homePath.trim() && environmentHome
        ? { ...config, homePath: environmentHome }
        : config,
    );
    return {
      binaryPath: expandHomePath(config.binaryPath, home),
      homePath: layout.sharedHomePath,
      launchArgs: resolveCodexLaunchArgs(config.launchArgs, processEnvironment),
      environment: processEnvironment,
    } satisfies CodexInstance;
  });

  const instances = Effect.fnUntraced(
    function* () {
      const settings = yield* serverSettings.getSettings.pipe(
        Effect.mapError(() => refuse("failed", "The app’s settings couldn’t be read.")),
      );
      const resolved: Array<Instance> = [];
      for (const [rawId, entry] of Object.entries(deriveProviderInstanceConfigMap(settings))) {
        const id = rawId as ProviderInstanceId;
        if (!resolveProviderInstanceEnabled(entry)) continue;
        if (entry.driver === "claudeAgent") {
          const config = decodeClaudeSettings(entry.config ?? {});
          if (Option.isSome(config)) {
            resolved.push({
              kind: "claude",
              id,
              claude: yield* claudeInstance(config.value, entry.environment),
            });
            continue;
          }
        } else if (entry.driver === "codex") {
          const config = decodeCodexSettings(entry.config ?? {});
          if (Option.isSome(config)) {
            resolved.push({
              kind: "codex",
              id,
              codex: yield* codexInstance(config.value, entry.environment),
            });
            continue;
          }
        }
        resolved.push({ kind: "other", id, driver: entry.driver });
      }
      return resolved;
    },
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
  );

  const instanceOf = Effect.fnUntraced(function* (id: ProviderInstanceId | undefined) {
    if (id === undefined) return yield* refuse("invalid", "Choose an agent.");
    const found = (yield* instances()).find((instance) => instance.id === id);
    if (found === undefined) return yield* refuse("notFound", "That agent isn’t set up here.");
    return found;
  });

  /** The project's folder, and the key Claude Code files it under: a worktree's main checkout. */
  const projectOf = Effect.fnUntraced(function* (projectId: ProjectId | undefined) {
    if (projectId === undefined) return null;
    const row = yield* projects
      .get(projectId)
      .pipe(Effect.mapError(() => refuse("failed", "The project couldn’t be read.")));
    if (Option.isNone(row)) return yield* refuse("invalid", "That project isn’t open in the app.");
    const cwd = row.value.workspaceRoot;
    const commonDir = yield* runner
      .run({
        command: "git",
        args: ["rev-parse", "--path-format=absolute", "--git-common-dir"],
        cwd,
        timeout: Duration.seconds(10),
      })
      .pipe(
        Effect.map((output) => (output.code === 0 ? output.stdout : null)),
        Effect.orElseSucceed(() => null),
      );
    return {
      cwd,
      key: trustKey(projectFolder(cwd, commonDir, path), path),
    } satisfies ClaudeProject;
  });

  /** Runs `use` with Codex's app-server for the instance, started in the project or home. */
  const withCodex = Effect.fn("AgentdConnectors.withCodex")(
    function* <A>(
      instance: CodexInstance,
      project: ClaudeProject | null,
      use: (api: CodexConfigApi) => Effect.Effect<A, AgentdCustomizeError>,
    ) {
      const { client } = yield* withCodexAppServerClient({
        binaryPath: instance.binaryPath,
        homePath: instance.homePath,
        launchArgs: instance.launchArgs,
        cwd: project?.cwd ?? home,
        environment: instance.environment,
      }).pipe(
        Effect.mapError(() => refuse("failed", "Codex couldn’t be started to read its config.")),
      );
      return yield* use({
        read: (cwd) => client.request("config/read", { cwd, includeLayers: true }),
        write: (params) => client.request("config/batchWrite", params),
      });
    },
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: Duration.seconds(30),
      orElse: () => Effect.fail(refuse("failed", "Codex took too long to answer.")),
    }),
  );

  const listInstance = (
    instance: Instance,
    project: ClaudeProject | null,
    pluginConnectors: ReadonlyArray<AgentdPlugins.PluginConnector>,
    gatewayRows: ReadonlyArray<AgentdConnector>,
  ): Effect.Effect<AgentdCustomizeAgentConnectors> => {
    const forAgent = (claudeOnlyToo: boolean) => [
      ...pluginConnectors
        .filter((connector) => claudeOnlyToo || !connector.claudeOnly)
        .map(pluginRow),
      ...gatewayRows,
    ];
    switch (instance.kind) {
      case "claude":
        return claude.list(instance.claude, project).pipe(
          Effect.map((listing) => ({
            instanceId: instance.id,
            supported: true,
            ...(listing.reason === undefined ? {} : { reason: listing.reason }),
            connectors: [...listing.connectors, ...forAgent(true)],
          })),
        );
      case "codex":
        return withCodex(instance.codex, project, (api) =>
          codex.list(api, project?.cwd ?? null),
        ).pipe(
          Effect.map((listing) => ({
            instanceId: instance.id,
            supported: true,
            connectors: [...listing.connectors, ...forAgent(false)],
          })),
          Effect.catch((error) =>
            Effect.succeed({
              instanceId: instance.id,
              supported: true,
              reason: error.message,
              connectors: forAgent(false),
            }),
          ),
        );
      case "other":
        return Effect.succeed({
          instanceId: instance.id,
          supported: false,
          reason: unsupportedConnectorReason(instance.driver),
          connectors: GATEWAY_MCP_DRIVERS.has(instance.driver) ? gatewayRows : [],
        });
    }
  };

  const readSettings = serverSettings.getSettings.pipe(
    Effect.mapError(() => refuse("failed", "The app’s settings couldn’t be read.")),
  );
  const writeSettings = (patch: Parameters<typeof serverSettings.updateSettings>[0]) =>
    serverSettings
      .updateSettings(patch)
      .pipe(Effect.mapError(() => refuse("failed", "The app’s settings couldn’t be saved.")));

  /** A server LibraOS Next can sign in to: http at an address it sends credentials to. */
  const signInServer = (name: string, config: McpServerConfig): ResolvedMcpServer | undefined =>
    config.transport.type === "http" &&
    !config.transport.url.includes("${") &&
    parseCredentialDestination(config.transport.url) !== undefined
      ? { name, transport: config.transport }
      : undefined;

  /**
   * A grant held is signed in, through any outage, so it stays possible to sign out of; only
   * without one is the server asked, and too slow an answer reads as no answer.
   */
  const signInOf = Effect.fn("AgentdConnectors.signInOf")(function* (server: ResolvedMcpServer) {
    if (Option.isNone(oauth)) return undefined;
    if (yield* oauth.value.holdsToken(server)) return "signedIn" as const;
    const status = yield* oauth.value
      .status(server)
      .pipe(Effect.timeoutOption(SIGN_IN_STATUS_WAIT), Effect.map(Option.getOrUndefined));
    return status === "signedIn"
      ? ("signedIn" as const)
      : status === "signedOut"
        ? ("needsSignIn" as const)
        : status === "noSignIn"
          ? ("noSignIn" as const)
          : ("error" as const);
  });

  const appRow = Effect.fn("AgentdConnectors.appRow")(function* (
    name: string,
    config: McpServerConfig,
  ) {
    const { transport } = config;
    const server = signInServer(name, config);
    const signIn: AgentdConnectorSignIn | undefined =
      server === undefined ? undefined : yield* signInOf(server);
    // Labs can offer a sign-in from a thread, but only a held grant changes its server's route.
    const reach =
      transport.type !== "http" || !config.enabled || transport.url.includes("${")
        ? undefined
        : signIn === "signedIn"
          ? ("libraosNext" as const)
          : ("agent" as const);
    return {
      name,
      ...(transport.type === "stdio"
        ? {
            transport: "stdio" as const,
            command: transport.command,
            args: transport.args,
            envNames: transport.env.map((variable) => variable.name).toSorted(),
            headerNames: [],
          }
        : {
            transport: "http" as const,
            url: transport.url,
            envNames: [],
            headerNames: transport.headers.map((variable) => variable.name).toSorted(),
          }),
      scope: "app",
      enabled: config.enabled,
      toggle: "none",
      removable: true,
      ...(signIn === undefined ? {} : { signIn }),
      ...(reach === undefined ? {} : { reach }),
      ...(transport.type === "http" && server === undefined
        ? { connectReason: "Sign it in from Settings → Tools." }
        : {}),
    } satisfies AgentdConnector;
  });

  /** Settings → Tools' servers; a failed read leaves the section out rather than the page. */
  const appConnectors = Effect.fn("AgentdConnectors.appConnectors")(
    function* () {
      const settings = yield* serverSettings.getSettings;
      const rows = yield* Effect.forEach(
        Object.entries(settings.mcpServers).toSorted(([left], [right]) =>
          left.localeCompare(right),
        ),
        ([name, config]) => appRow(name, config),
        { concurrency: 4 },
      );
      return {
        gatewayEnabled:
          managedCapabilityDenial(serverSettings.managedPolicy, "mcpGateway") === undefined,
        connectors: rows,
      };
    },
    Effect.orElseSucceed(() => undefined),
  );

  const appServer = (settings: ServerSettingsValue, name: string) =>
    Object.hasOwn(settings.mcpServers, name) ? settings.mcpServers[name] : undefined;

  /** One of the app's servers that LibraOS Next can sign in to now, and its sign-in client. */
  const appSignIn = Effect.fn("AgentdConnectors.appSignIn")(function* (
    name: string,
    action: "connect" | "disconnect",
  ) {
    const settings = yield* readSettings;
    const config = appServer(settings, name);
    if (config === undefined) {
      return yield* refuse("notFound", `There’s no LibraOS Next connector named ${name}.`);
    }
    if (action === "connect" && !config.enabled) {
      return yield* refuse("unsupported", `The ${name} connector is turned off.`);
    }
    const server = signInServer(name, config);
    if (server === undefined || Option.isNone(oauth)) {
      return yield* refuse("unsupported", `LibraOS Next can’t sign ${name} in.`);
    }
    return { server, client: oauth.value };
  });
  const signInFailed = (error: McpClientOAuth.McpClientOAuthError) =>
    refuse("failed", error.detail);

  // No Labs switch: a server connected here reaches agents through the local gateway either way.
  const connectStart = Effect.fn("AgentdConnectors.connectStart")(function* (
    input: AgentdConnectorConnectInput,
  ) {
    const { server, client } = yield* appSignIn(input.name, "connect");
    // The browser's return finishes it as a pasted address would, relays and all.
    const { authorizationUrl, attemptId, listening } = yield* client
      .start(server, (callbackUrl) =>
        connectComplete({ ...input, callbackUrl }).pipe(Effect.ignore),
      )
      .pipe(Effect.mapError(signInFailed));
    return { authorizationUrl, attemptId, listening } satisfies AgentdConnectorConnectStarted;
  });

  const connectComplete = Effect.fn("AgentdConnectors.connectComplete")(function* (
    input: AgentdConnectorConnectCompleteInput,
  ) {
    const { server, client } = yield* appSignIn(input.name, "connect");
    const signedIn = yield* client
      .complete(server, input.callbackUrl)
      .pipe(Effect.mapError(signInFailed));
    // Open relays to an older grant's route end; new sessions route to the server.
    if (signedIn && Option.isSome(mcpGateway)) yield* mcpGateway.value.serverChanged(input.name);
    return yield* relist(input);
  });

  // Labs off doesn't block it: every sign-in needs a way out.
  const disconnect = Effect.fn("AgentdConnectors.disconnect")(function* (
    input: AgentdConnectorConnectInput,
  ) {
    const { server, client } = yield* appSignIn(input.name, "disconnect");
    const endRelays = Option.isSome(mcpGateway)
      ? mcpGateway.value.serverChanged(input.name)
      : Effect.void;
    yield* client.signOut(server, endRelays).pipe(Effect.mapError(signInFailed));
    return yield* relist(input);
  });

  const probe = Effect.fn("AgentdConnectors.probe")(function* (input: AgentdConnectorProbeInput) {
    const url = input.url.trim();
    if (!/^https?:\/\/\S+$/i.test(url)) {
      return yield* refuse("invalid", "Enter the server’s http:// or https:// address.");
    }
    const server = signInServer("connector", {
      enabled: true,
      transport: { type: "http", url, headers: [] },
    });
    const signIn = server === undefined ? undefined : yield* signInOf(server);
    return {
      signIn:
        signIn === "needsSignIn" || signIn === "signedIn"
          ? "oauth"
          : signIn === "error"
            ? "unreachable"
            : "none",
    } satisfies AgentdConnectorProbe;
  });

  const addApp = Effect.fn("AgentdConnectors.addApp")(function* (input: AgentdConnectorAddInput) {
    if (!isMcpServerName(input.name)) {
      return yield* refuse("invalid", `${input.name} can’t be used as a connector’s name.`);
    }
    const settings = yield* readSettings;
    if (appServer(settings, input.name) !== undefined) {
      return yield* refuse("invalid", `LibraOS Next already has a connector named ${input.name}.`);
    }
    const config = appServerConfig(input.server);
    // A grant left at this name and address, such as from a removal whose sign-out failed, goes
    // first, so the new server doesn't come back already signed in.
    const server = signInServer(input.name, config);
    if (server !== undefined && Option.isSome(oauth) && (yield* oauth.value.holdsToken(server))) {
      yield* oauth.value.signOut(server).pipe(Effect.mapError(signInFailed));
    }
    yield* writeSettings({ mcpServers: { [input.name]: config } });
  });

  const removeApp = Effect.fn("AgentdConnectors.removeApp")(function* (name: string) {
    const settings = yield* readSettings;
    const config = appServer(settings, name);
    if (config === undefined) {
      return yield* refuse("notFound", `There’s no LibraOS Next connector named ${name}.`);
    }
    const server = signInServer(name, config);
    if (server !== undefined && Option.isSome(oauth)) {
      const endRelays = Option.isSome(mcpGateway)
        ? mcpGateway.value.serverChanged(name)
        : Effect.void;
      yield* oauth.value.signOut(server, endRelays).pipe(Effect.mapError(signInFailed));
    }
    yield* writeSettings({ mcpServers: { [name]: null } });
  });

  const list = Effect.fn("AgentdConnectors.list")(function* (input: AgentdConnectorsListInput) {
    const project = yield* projectOf(input.projectId);
    const pluginConnectors =
      input.projectId === undefined ? [] : yield* plugins.connectors(input.projectId);
    const gatewayRows = Option.isNone(gatewayMcp)
      ? []
      : (yield* gatewayMcp.value.connectors(input.projectId)).map((connector) =>
          gatewayRow(connector, input.projectId),
        );
    const [agents, app] = yield* Effect.all(
      [
        Effect.forEach(
          yield* instances(),
          (instance) => listInstance(instance, project, pluginConnectors, gatewayRows),
          { concurrency: "unbounded" },
        ),
        appConnectors(),
      ],
      { concurrency: "unbounded" },
    );
    return { agents, ...(app === undefined ? {} : { app }) } satisfies AgentdConnectors;
  });
  const relist = (input: { readonly projectId?: ProjectId | undefined }) =>
    list(input.projectId === undefined ? {} : { projectId: input.projectId });

  const rowOf = (rows: ReadonlyArray<AgentdConnector>, ref: AgentdConnectorRef) => {
    const row = rows.find(
      (candidate) => candidate.name === ref.name && candidate.scope === ref.scope,
    );
    return row === undefined
      ? Effect.fail(refuse("notFound", `There’s no ${ref.scope} connector named ${ref.name}.`))
      : Effect.succeed(row);
  };
  const lockedUnless = (allowed: boolean, row: AgentdConnector, fallback: string) =>
    allowed ? Effect.void : Effect.fail(refuse("locked", row.problem ?? fallback));
  const notHere = (scope: AgentdConnectorRef["scope"]) =>
    scope === "app"
      ? Effect.fail(refuse("locked", "Switch it on or off under Settings → Tools."))
      : scope === "agentdPlugin"
        ? Effect.fail(refuse("locked", "It comes with a plugin; change it on the Plugins pane."))
        : scope === "gateway"
          ? Effect.fail(
              refuse("locked", "It comes with a gateway; remove the gateway under Providers."),
            )
          : Effect.void;
  const unsupported = (instance: Instance) =>
    instance.kind === "other"
      ? Effect.fail(refuse("unsupported", unsupportedConnectorReason(instance.driver)))
      : Effect.void;
  const needProject = <A>(project: A | null, message: string) =>
    project === null ? Effect.fail(refuse("invalid", message)) : Effect.succeed(project);

  const setEnabled = Effect.fn("AgentdConnectors.setEnabled")(function* (
    input: AgentdConnectorSetEnabledInput,
  ) {
    if (input.scope === "gateway") {
      if (Option.isNone(gatewayMcp)) {
        return yield* refuse("notFound", `There’s no gateway connector named ${input.name}.`);
      }
      yield* gatewayMcp.value
        .setEnabled({ name: input.name, enabled: input.enabled, projectId: input.projectId })
        .pipe(Effect.mapError((error) => refuse("notFound", error.message)));
      return yield* list(input.projectId === undefined ? {} : { projectId: input.projectId });
    }
    yield* notHere(input.scope);
    const instance = yield* instanceOf(input.instanceId);
    yield* unsupported(instance);
    const project = yield* projectOf(input.projectId);
    const cantSwitch = "It can’t be switched here.";
    if (instance.kind === "claude") {
      const chosen = yield* needProject(
        project,
        "Choose a project: Claude Code switches connectors per project.",
      );
      const row = yield* rowOf((yield* claude.list(instance.claude, chosen)).connectors, input);
      yield* lockedUnless(row.toggle !== "none", row, cantSwitch);
      yield* claude.setEnabled(instance.claude, chosen, input.name, input.enabled);
    } else if (instance.kind === "codex") {
      yield* withCodex(instance.codex, project, (api) =>
        Effect.gen(function* () {
          const listing = yield* codex.list(api, project?.cwd ?? null);
          const row = yield* rowOf(listing.connectors, input);
          yield* lockedUnless(row.toggle !== "none", row, cantSwitch);
          yield* codex.setEnabled(api, input.name, input.enabled, listing.userVersion);
        }),
      );
    }
    return yield* list(input.projectId === undefined ? {} : { projectId: input.projectId });
  });

  const add = Effect.fn("AgentdConnectors.add")(function* (input: AgentdConnectorAddInput) {
    if (!CONNECTOR_NAME.test(input.name)) {
      return yield* refuse(
        "invalid",
        "A connector’s name is up to 64 letters, digits, hyphens and underscores.",
      );
    }
    const { server } = input;
    if (server.transport === "stdio" && server.command.trim() === "") {
      return yield* refuse("invalid", "Enter the command that starts the server.");
    }
    if (server.transport === "http" && !/^https?:\/\/\S+$/i.test(server.url)) {
      return yield* refuse("invalid", "Enter the server’s http:// or https:// address.");
    }
    if (input.scope === "app") {
      yield* addApp(input);
      return yield* relist(input);
    }
    const instance = yield* instanceOf(input.instanceId);
    yield* unsupported(instance);
    const project = yield* projectOf(input.projectId);
    if (instance.kind === "claude") {
      if (input.scope === "local") yield* needProject(project, "Choose the project to add it to.");
      yield* claude.add(instance.claude, project, input.name, input.scope, server);
    } else if (instance.kind === "codex") {
      if (input.scope !== "user") {
        return yield* refuse(
          "unsupported",
          "Codex keeps a person’s connectors for every project; add it for all projects.",
        );
      }
      yield* withCodex(instance.codex, project, (api) =>
        Effect.gen(function* () {
          const listing = yield* codex.list(api, project?.cwd ?? null);
          // Codex merges tables of one name across its config files into a single server.
          if (listing.connectors.some((row) => row.name === input.name)) {
            return yield* refuse("invalid", `Codex already has a connector named ${input.name}.`);
          }
          yield* codex.add(api, input.name, server, listing.userVersion);
        }),
      );
    }
    return yield* list(input.projectId === undefined ? {} : { projectId: input.projectId });
  });

  const remove = Effect.fn("AgentdConnectors.remove")(function* (input: AgentdConnectorRef) {
    if (input.scope === "app") {
      yield* removeApp(input.name);
      return yield* relist(input);
    }
    yield* notHere(input.scope);
    const instance = yield* instanceOf(input.instanceId);
    yield* unsupported(instance);
    const project = yield* projectOf(input.projectId);
    const notRemovable = "Only connectors added for you or for this project can be removed here.";
    if (instance.kind === "claude") {
      const row = yield* rowOf((yield* claude.list(instance.claude, project)).connectors, input);
      if (!row.removable || (row.scope !== "user" && row.scope !== "local")) {
        return yield* refuse("locked", notRemovable);
      }
      yield* claude.remove(instance.claude, project, input.name, row.scope);
    } else if (instance.kind === "codex") {
      yield* withCodex(instance.codex, project, (api) =>
        Effect.gen(function* () {
          const listing = yield* codex.list(api, project?.cwd ?? null);
          const row = yield* rowOf(listing.connectors, input);
          yield* lockedUnless(row.removable, row, notRemovable);
          yield* codex.remove(api, input.name, listing.userVersion);
        }),
      );
    }
    return yield* list(input.projectId === undefined ? {} : { projectId: input.projectId });
  });

  return AgentdConnectorsService.of({
    list,
    setEnabled,
    add,
    remove,
    probe,
    connectStart,
    connectComplete,
    disconnect,
  });
});

export const layer = Layer.effect(AgentdConnectorsService, make);

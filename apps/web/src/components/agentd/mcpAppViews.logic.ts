import type { AgentdPluginListing } from "@t3tools/contracts/agentdPlugins";

/** The plugin whose MCP server an app view came from, if a plugin gave that server. */
export type McpAppViewPlugin =
  | { readonly kind: "none" }
  | { readonly kind: "on"; readonly plugin: AgentdPluginListing }
  | { readonly kind: "off"; readonly plugin: AgentdPluginListing };

/**
 * Plugins give their MCP servers to agents under the manifest's own names, so a view's server
 * name finds its plugin. A plugin that is on wins over one that is off with the same name, as only
 * the one that is on can have given the server.
 */
export function mcpAppViewPlugin(
  plugins: ReadonlyArray<AgentdPluginListing> | undefined,
  server: string,
): McpAppViewPlugin {
  const givers = (plugins ?? []).filter((plugin) =>
    plugin.mcpServers?.some((candidate) => candidate.name === server),
  );
  const on = givers.find((plugin) => plugin.state !== "off");
  if (on !== undefined) return { kind: "on", plugin: on };
  const off = givers[0];
  return off === undefined ? { kind: "none" } : { kind: "off", plugin: off };
}

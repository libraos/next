import type { AgentdPluginListing } from "@t3tools/contracts/agentdPlugins";
import { describe, expect, it } from "vite-plus/test";

import { mcpAppViewPlugin } from "./mcpAppViews.logic";

function plugin(
  id: string,
  state: AgentdPluginListing["state"],
  servers: ReadonlyArray<string>,
): AgentdPluginListing {
  return {
    id,
    origin: { kind: "official" },
    name: id,
    description: "",
    author: "",
    licence: "",
    version: "1.0.0",
    hooks: [],
    enabled: state !== "off",
    state,
    mcpServers: servers.map((name) => ({ name, command: name, args: [], env: [], missing: [] })),
  };
}

describe("mcpAppViewPlugin", () => {
  it("finds no plugin while the listing is unknown or no plugin gave the server", () => {
    expect(mcpAppViewPlugin(undefined, "outreach")).toEqual({ kind: "none" });
    expect(mcpAppViewPlugin([plugin("other", "on", ["other"])], "outreach")).toEqual({
      kind: "none",
    });
  });

  it("finds the plugin that gave the server, on or off", () => {
    const on = plugin("outreach", "on", ["outreach"]);
    const off = plugin("outreach", "off", ["outreach"]);
    expect(mcpAppViewPlugin([on], "outreach")).toEqual({ kind: "on", plugin: on });
    expect(mcpAppViewPlugin([off], "outreach")).toEqual({ kind: "off", plugin: off });
  });

  it("counts a plugin waiting on setup or a hook as on, as its switch is", () => {
    const missing = plugin("outreach", "missing", ["outreach"]);
    expect(mcpAppViewPlugin([missing], "outreach")).toEqual({ kind: "on", plugin: missing });
  });

  it("prefers a plugin that is on when two give a server of the same name", () => {
    const off = plugin("a", "off", ["mail"]);
    const on = plugin("b", "on", ["mail"]);
    expect(mcpAppViewPlugin([off, on], "mail")).toEqual({ kind: "on", plugin: on });
  });
});

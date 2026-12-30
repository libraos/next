import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import { McpServerName, McpServerProjectOverrides, McpServers } from "./agentTools.ts";

const isName = Schema.is(McpServerName);
const decodeName = Schema.decodeSync(McpServerName);
const decodeServers = Schema.decodeSync(McpServers);
const decodeOverrides = Schema.decodeSync(McpServerProjectOverrides);

describe("MCP server names", () => {
  it.each([
    "libraos-next",
    "libraos-next-direct",
    "agentd-next",
    "agentd-next-direct",
    "t3-code",
    "t3-code-direct",
  ])("reserves %s for the app across environment and project settings", (name) => {
    expect(isName(name)).toBe(false);
    expect(() => decodeName(name)).toThrow(/reserved/);
    const transport = { type: "stdio", command: "custom-mcp", args: [], env: [] } as const;
    expect(() => decodeServers({ [name]: { enabled: true, transport } })).toThrow(/reserved/);
    expect(() => decodeOverrides({ [name]: { enabled: false } })).toThrow(/reserved/);
  });

  it("keeps user servers with distinct names", () => {
    const servers = {
      reports: {
        enabled: true,
        transport: { type: "http", url: "https://example.com/mcp", headers: [] },
      },
    } as const;
    expect(decodeServers(servers)).toEqual(servers);
    expect(decodeOverrides({ reports: { enabled: false } })).toEqual({
      reports: { enabled: false },
    });
  });
});

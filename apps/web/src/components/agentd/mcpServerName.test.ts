import { APP_MCP_SERVER_NAME } from "@t3tools/shared/t3McpToolPresentation";
import { describe, expect, it } from "vite-plus/test";

import { MCP_APPS } from "../mcp/mcpApps";

const setupText = (id: string): readonly string[] => {
  const app = MCP_APPS.find((candidate) => candidate.id === id)!;
  const commands =
    app.handoff.kind === "commands" ? app.handoff.commands("https://example.test/mcp") : [];
  return [...commands, ...app.steps];
};

describe("the MCP server name in setup instructions", () => {
  it("is the one the app gives its own server", () => {
    const hermes = setupText("hermes-agent").join("\n");
    expect(hermes).toContain(`hermes mcp add ${APP_MCP_SERVER_NAME} --url`);
    expect(hermes).toContain(`Add ${APP_MCP_SERVER_NAME} under mcp_servers`);
    expect(hermes).toContain(`hermes mcp login ${APP_MCP_SERVER_NAME}`);
    const openClaw = setupText("openclaw").join("\n");
    expect(openClaw).toContain(`openclaw mcp add ${APP_MCP_SERVER_NAME} --url`);
    expect(openClaw).toContain(`openclaw mcp login ${APP_MCP_SERVER_NAME}`);
  });

  it("is never upstream's", () => {
    for (const app of MCP_APPS) {
      expect(setupText(app.id).join("\n"), app.name).not.toMatch(/\bt3[\s_-]?code\b/i);
    }
  });
});

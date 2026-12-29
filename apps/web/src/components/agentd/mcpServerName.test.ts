import { APP_MCP_SERVER_NAME } from "@t3tools/shared/t3McpToolPresentation";
import { describe, expect, it } from "vite-plus/test";

import { MCP_APPS, type McpApp } from "../mcp/mcpApps";

const MCP_URL = "https://example.test/mcp";

const commandsOf = (app: McpApp): readonly string[] =>
  app.handoff.kind === "commands" ? app.handoff.commands(MCP_URL) : [];

const appById = (id: string): McpApp => {
  const matches = MCP_APPS.filter((app) => app.id === id);
  expect(matches, id).toHaveLength(1);
  return matches[0]!;
};

/** The one server name `pattern` captures from `lines`. */
const serverName = (lines: readonly string[], pattern: RegExp) => {
  const names = lines.flatMap((line) => pattern.exec(line)?.[1] ?? []);
  expect(names, String(pattern)).toHaveLength(1);
  return names[0];
};

describe("the MCP server name in setup instructions", () => {
  it("is the app's own in Hermes Agent's command and manual steps", () => {
    const app = appById("hermes-agent");
    // `add` signs in by itself; a `login` after it would clear that sign-in.
    expect(commandsOf(app)).toEqual([
      `hermes mcp add ${APP_MCP_SERVER_NAME} --url ${MCP_URL} --auth oauth --connect-timeout 315`,
    ]);
    expect(app.steps).toEqual([
      `Add ${APP_MCP_SERVER_NAME} under mcp_servers in ~/.hermes/config.yaml, with the URL and auth: oauth.`,
      `Run hermes mcp login ${APP_MCP_SERVER_NAME}.`,
    ]);
    const registered = serverName(app.steps, /^Add (\S+) under mcp_servers /);
    expect(serverName(app.steps, /^Run hermes mcp login (\S+)\.$/)).toBe(registered);
    expect(serverName(commandsOf(app), /^hermes mcp add (\S+) /)).toBe(registered);
  });

  it("is the app's own in OpenClaw's commands", () => {
    const app = appById("openclaw");
    const commands = commandsOf(app);
    expect(commands).toEqual([
      "openclaw gateway stop",
      `openclaw mcp add ${APP_MCP_SERVER_NAME} --url ${MCP_URL} --transport streamable-http --auth oauth`,
      `openclaw mcp login ${APP_MCP_SERVER_NAME}`,
      "openclaw gateway start",
    ]);
    expect(serverName(commands, /^openclaw mcp login (\S+)$/)).toBe(
      serverName(commands, /^openclaw mcp add (\S+) /),
    );
    expect(app.steps.join("\n")).not.toContain("openclaw mcp");
  });

  it("is never upstream's in any app's commands or steps", () => {
    for (const app of MCP_APPS) {
      for (const line of [...commandsOf(app), ...app.steps]) {
        expect(line, app.name).not.toMatch(/\bt3[\s_-]?code\b/i);
      }
    }
  });
});

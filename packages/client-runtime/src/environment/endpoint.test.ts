import type { ServerInstallation } from "@t3tools/contracts/environment";
import type { ServerConfig } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import { deriveWsBaseUrl, normalizeHttpBaseUrl } from "./endpoint.ts";
import { triageCliCommand } from "./triageCommand.ts";

describe("advertised endpoint helpers", () => {
  it("normalizes HTTP and WebSocket base URLs", () => {
    expect(normalizeHttpBaseUrl("https://example.com/path?x=1#hash")).toBe("https://example.com/");
    expect(normalizeHttpBaseUrl("wss://example.com/socket")).toBe("https://example.com/");
    expect(deriveWsBaseUrl("https://example.com/api")).toBe("wss://example.com/");
    expect(deriveWsBaseUrl("http://127.0.0.1:3773")).toBe("ws://127.0.0.1:3773/");
  });
});

describe("triageCliCommand", () => {
  const configWith = (serverInstallation?: ServerInstallation) =>
    ({ environment: { capabilities: { serverInstallation } } }) as unknown as ServerConfig;

  it("names the launcher the server reports, else libraos", () => {
    expect(
      triageCliCommand(
        configWith({
          kind: "t3-launcher",
          launcher: "/opt/maria's bin/t3",
          baseDir: "/data/t3 home",
        }),
      ),
    ).toBe("'/opt/maria'\\''s bin/t3' triage --base-dir '/data/t3 home'");
    expect(triageCliCommand(configWith({ kind: "npx" }))).toBe("libraos triage");
    expect(triageCliCommand(null)).toBe("libraos triage");
  });
});

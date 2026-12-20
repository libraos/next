import { describe, expect, it } from "vite-plus/test";

import { resolveWebConsoleOrigin, resolveWebGatewayOrigin } from "./libraosConsole.logic";

describe("resolveWebConsoleOrigin", () => {
  it("opens LibraOS's Console unless the dev server passes another", () => {
    expect(resolveWebConsoleOrigin(true, undefined)).toEqual({
      origin: "https://console.libraos.com",
    });
    expect(resolveWebConsoleOrigin(true, " http://localhost:8080/ ")).toEqual({
      origin: "http://localhost:8080",
    });
  });

  it("a built app ignores the development origin", () => {
    expect(resolveWebConsoleOrigin(false, "http://localhost:8080")).toEqual({
      origin: "https://console.libraos.com",
    });
  });

  it("refuses plain http off this machine and says why", () => {
    const resolved = resolveWebConsoleOrigin(true, "http://192.168.1.20:8080");
    expect(resolved.origin).toBe("https://console.libraos.com");
    expect(resolved.refused).toContain("VITE_LIBRAOS_DEV_CONSOLE_ORIGIN");
    expect(resolved.refused).toContain("must use https://");
  });
});

describe("resolveWebGatewayOrigin", () => {
  it("recognizes the dev server's Gateway, and a built app only LibraOS's own", () => {
    expect(resolveWebGatewayOrigin(true, "http://localhost:8900/")).toEqual({
      origin: "http://localhost:8900",
    });
    expect(resolveWebGatewayOrigin(false, "http://localhost:8900")).toEqual({
      origin: "https://api.libraos.com",
    });
    const refused = resolveWebGatewayOrigin(true, "http://192.168.1.20:8900");
    expect(refused.origin).toBe("https://api.libraos.com");
    expect(refused.refused).toContain("VITE_LIBRAOS_DEV_GATEWAY_ORIGIN");
  });
});

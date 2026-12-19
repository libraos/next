import { describe, expect, it } from "@effect/vitest";

import serverBuildConfig from "../../vite.config.ts";
import {
  consolePageUrl,
  isPackedBuild,
  resolveConsoleOrigin,
  resolveGatewayOrigin,
} from "./consoleOrigin.ts";

const LOCAL = { LIBRAOS_DEV_CONSOLE_ORIGIN: "http://localhost:8080" };

describe("resolveConsoleOrigin", () => {
  it("uses LibraOS's Console unless a source run names another", () => {
    expect(resolveConsoleOrigin({}, false)).toEqual({
      origin: "https://console.libraos.com",
      override: false,
    });
    expect(resolveConsoleOrigin(LOCAL, false)).toEqual({
      origin: "http://localhost:8080",
      override: true,
    });
  });

  it("a packed server, as every release is, ignores the override, even a malformed one", () => {
    for (const value of ["http://localhost:8080", "http://192.168.1.20:8080", "nonsense"]) {
      expect(resolveConsoleOrigin({ LIBRAOS_DEV_CONSOLE_ORIGIN: value }, true)).toEqual({
        origin: "https://console.libraos.com",
        override: false,
      });
    }
  });

  it("the packed server's build defines the switch, and a test run from source has none", () => {
    expect(serverBuildConfig.pack?.define).toMatchObject({ __LIBRAOS_PACKED_BUILD__: "true" });
    expect(isPackedBuild).toBe(false);
  });

  it("refuses plain http off this machine and a malformed value, naming the variable", () => {
    expect(
      resolveConsoleOrigin({ LIBRAOS_DEV_CONSOLE_ORIGIN: "http://10.0.0.5:8080" }, false),
    ).toEqual({
      refused:
        'LIBRAOS_DEV_CONSOLE_ORIGIN: "http://10.0.0.5:8080" must use https://; http:// works only for a Console on this machine (localhost, 127.0.0.1 or [::1]).',
    });
    expect(resolveConsoleOrigin({ LIBRAOS_DEV_CONSOLE_ORIGIN: "localhost" }, false)).toEqual({
      refused:
        'LIBRAOS_DEV_CONSOLE_ORIGIN: "localhost" is not a URL, such as http://localhost:8080.',
    });
  });
});

describe("resolveGatewayOrigin", () => {
  const BOTH = { ...LOCAL, LIBRAOS_DEV_GATEWAY_ORIGIN: "http://127.0.0.1:8900/" };

  it("uses LibraOS's Gateway unless a source run names another", () => {
    expect(resolveGatewayOrigin({}, false)).toEqual({
      origin: "https://api.libraos.com",
      override: false,
    });
    expect(resolveGatewayOrigin(BOTH, false)).toEqual({
      origin: "http://127.0.0.1:8900",
      override: true,
    });
  });

  it("refuses a development Console alone, whose keys would go to LibraOS's Gateway", () => {
    const resolved = resolveGatewayOrigin(LOCAL, false);
    expect("refused" in resolved && resolved.refused).toContain(
      "LIBRAOS_DEV_CONSOLE_ORIGIN is set but LIBRAOS_DEV_GATEWAY_ORIGIN is not",
    );
    // Naming LibraOS's own Gateway is a choice, not an oversight.
    expect(
      resolveGatewayOrigin(
        { ...LOCAL, LIBRAOS_DEV_GATEWAY_ORIGIN: "https://api.libraos.com" },
        false,
      ),
    ).toEqual({ origin: "https://api.libraos.com", override: false });
  });

  it("a packed server ignores both overrides, even malformed ones", () => {
    for (const value of ["http://localhost:8900", "http://10.0.0.5:8900", "nonsense"]) {
      expect(resolveGatewayOrigin({ ...LOCAL, LIBRAOS_DEV_GATEWAY_ORIGIN: value }, true)).toEqual({
        origin: "https://api.libraos.com",
        override: false,
      });
    }
    expect(resolveGatewayOrigin(LOCAL, true)).toEqual({
      origin: "https://api.libraos.com",
      override: false,
    });
  });

  it("refuses plain http off this machine, naming the variable", () => {
    expect(
      resolveGatewayOrigin({ LIBRAOS_DEV_GATEWAY_ORIGIN: "http://10.0.0.5:8900" }, false),
    ).toEqual({
      refused:
        'LIBRAOS_DEV_GATEWAY_ORIGIN: "http://10.0.0.5:8900" must use https://; http:// works only for a Gateway on this machine (localhost, 127.0.0.1 or [::1]).',
    });
  });
});

describe("consolePageUrl", () => {
  it("takes https anywhere, and http only on the Console's own origin", () => {
    expect(consolePageUrl("https://checkout.example/c", "http://localhost:8080")).toBe(
      "https://checkout.example/c",
    );
    expect(consolePageUrl("http://localhost:8080/credits", "http://localhost:8080")).toBe(
      "http://localhost:8080/credits",
    );
    expect(consolePageUrl("http://localhost:9999/credits", "http://localhost:8080")).toBeNull();
    expect(
      consolePageUrl("http://localhost:8080/credits", "https://console.libraos.com"),
    ).toBeNull();
  });
});

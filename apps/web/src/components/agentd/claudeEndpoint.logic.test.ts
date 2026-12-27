import { LIBRAOS_GATEWAY_ORIGIN } from "@t3tools/contracts/libraosGateway";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import { claudeThirdPartyEndpointHost } from "./claudeEndpoint.logic";

const claude = ProviderDriverKind.make("claudeAgent");

describe("claudeThirdPartyEndpointHost", () => {
  it("names a relay's host", () => {
    expect(
      claudeThirdPartyEndpointHost({
        driver: claude,
        auth: { endpoint: "https://relay.example.com:8443" },
      }),
    ).toBe("relay.example.com:8443");
  });

  it("leaves Anthropic's API, LibraOS Gateway and a sign-in alone", () => {
    expect(
      claudeThirdPartyEndpointHost({
        driver: claude,
        auth: { endpoint: "https://api.anthropic.com" },
      }),
    ).toBeNull();
    expect(
      claudeThirdPartyEndpointHost({ driver: claude, auth: { endpoint: LIBRAOS_GATEWAY_ORIGIN } }),
    ).toBeNull();
    expect(claudeThirdPartyEndpointHost({ driver: claude, auth: {} })).toBeNull();
  });

  it("leaves other agents alone", () => {
    expect(
      claudeThirdPartyEndpointHost({
        driver: ProviderDriverKind.make("codex"),
        auth: { endpoint: "https://relay.example.com" },
      }),
    ).toBeNull();
  });
});

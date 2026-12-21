import * as Schema from "effect/Schema";
import { describe, expect, it } from "@effect/vitest";

import {
  CustomGatewaySaveInput,
  CustomGatewaySetting,
  customGatewayAgentsOf,
  customGatewayCloudEndpoint,
  customGatewayCloudProblem,
  customGatewayIdOfInstance,
  defaultGatewayName,
  customGatewayWorkerUrl,
  isGatewayInstanceId,
  listsGatewayCatalog,
} from "./customGateway.ts";

const decodeGatewaySetting = Schema.decodeUnknownSync(CustomGatewaySetting);
const decodeGatewaySaveInput = Schema.decodeUnknownSync(CustomGatewaySaveInput);

describe("defaultGatewayName", () => {
  it("names a gateway with no name typed after its URL's host", () => {
    expect(defaultGatewayName("https://40.49.6.2:18643/v1")).toBe("40.49.6.2");
    expect(defaultGatewayName(" https://gateway.meganova.ai/v1/ ")).toBe("gateway.meganova.ai");
    expect(defaultGatewayName("http://[::1]:8080/v1")).toBe("::1");
    expect(defaultGatewayName("not a url")).toBe("not a url");
  });
});

describe("a gateway as a cloud task's endpoint", () => {
  it("takes a public https URL on 443 and says why it refuses any other", () => {
    expect(customGatewayCloudProblem("https://openrouter.ai/api/v1")).toBeNull();
    expect(customGatewayCloudProblem(" https://gateway.example.com:443/v1/ ")).toBeNull();
    expect(customGatewayCloudProblem("http://gateway.example.com/v1")).toBe("not-https");
    expect(customGatewayCloudProblem("not a url")).toBe("not-https");
    expect(customGatewayCloudProblem("https://40.49.6.2:18643/v1")).toBe("port");
    expect(customGatewayCloudProblem("https://user:pw@gateway.example.com/v1")).toBe("credentials");
    expect(customGatewayCloudProblem("https://gateway.example.com/v1?key=1")).toBe("credentials");
    for (const url of [
      "https://localhost/v1",
      "https://127.0.0.1/v1",
      "https://10.1.2.3/v1",
      "https://172.20.0.1/v1",
      "https://192.168.1.10/v1",
      "https://100.100.1.1/v1",
      "https://169.254.169.254/v1",
      "https://[::1]/v1",
      "https://[fd00::1]/v1",
      "https://proxy.internal/v1",
      "https://printer.local/v1",
      "https://gateway/v1",
    ]) {
      expect(customGatewayCloudProblem(url)).toBe("private");
    }
    expect(customGatewayCloudProblem("https://172.32.0.1/v1")).toBeNull();
  });

  it("gives Engine OpenAI's base under /v1 and Anthropic's at the root", () => {
    expect(customGatewayCloudEndpoint("openai", "https://openrouter.ai/api/v1/")).toBe(
      "https://openrouter.ai/api/v1",
    );
    expect(customGatewayCloudEndpoint("both", "https://gateway.example.com")).toBe(
      "https://gateway.example.com/v1",
    );
    expect(customGatewayCloudEndpoint("anthropic", "https://gateway.example.com/v1")).toBe(
      "https://gateway.example.com",
    );
  });
});

describe("gateway instance ids", () => {
  it("recognizes every gateway agent, Pi included, and nothing else", () => {
    for (const id of ["libraosClaude", "libraosCodex", "libraosOpencode", "libraosPi"]) {
      expect(isGatewayInstanceId(id)).toBe(true);
    }
    for (const agent of ["claude", "codex", "opencode", "pi", "antigravity"]) {
      expect(customGatewayIdOfInstance(`gw-a1-${agent}`)).toBe("a1");
    }
    // A custom gateway's Antigravity lists the gateway's Gemini models; LibraOS's lists agy's own.
    expect(listsGatewayCatalog("gw-a1-antigravity")).toBe(true);
    expect(listsGatewayCatalog("libraosAntigravity")).toBe(false);
    expect(listsGatewayCatalog("gw-a1-pi")).toBe(true);
    for (const id of ["pi", "codex", "gw-a1-cursor", "gw-A1-pi"]) {
      expect(isGatewayInstanceId(id)).toBe(false);
    }
  });

  it("decodes saved gateways and offers agents for their format", () => {
    for (const format of ["openai", "anthropic", "both"]) {
      const setting = { id: "a1", name: "Work", url: "https://example.com/v1", format };
      expect(decodeGatewaySetting(setting)).toEqual(setting);
      const input = { url: setting.url, format, key: "key" };
      expect(decodeGatewaySaveInput(input)).toEqual(input);
    }
    expect(customGatewayAgentsOf("openai")).toEqual(["codex", "opencode", "pi"]);
    expect(customGatewayAgentsOf("anthropic")).toEqual(["claude", "opencode"]);
    // Only a gateway in both formats is taken to serve Gemini, so only it offers Antigravity.
    expect(customGatewayAgentsOf("both")).toEqual([
      "claude",
      "codex",
      "opencode",
      "pi",
      "antigravity",
    ]);
    expect(customGatewayWorkerUrl("antigravity", "https://40.49.6.2:18643/v1/")).toBe(
      "https://40.49.6.2:18643",
    );
    expect(decodeGatewaySaveInput({ extendId: "a1" })).toEqual({ extendId: "a1" });
  });
});

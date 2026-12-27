import type { CustomGatewaySummary } from "@t3tools/contracts/customGateway";
import { describe, expect, it } from "vite-plus/test";

import {
  cloudGatewayEndpoint,
  readWorkerGatewayRecord,
  workerGatewayChoice,
  workerGatewayRecordText,
} from "./workerGatewaySetting.ts";

const gateway = (format: CustomGatewaySummary["format"], hasKey = true): CustomGatewaySummary => ({
  id: "gw1",
  name: "Team GW",
  url: "https://gw.example/v1/",
  format,
  hasKey,
  modelCount: 1,
  models: ["m-large"],
  hiddenModels: [],
  mediaModels: [],
  agents: [],
});
const keyFile = (id: string) => `/secrets/${id}.bin`;
const pick = { id: "gw1", model: "m-large" };

describe("cloudGatewayEndpoint", () => {
  it("gives a cloud task the gateway's base URL, its format and its key's own file", () => {
    expect(cloudGatewayEndpoint("gw1", [gateway("openai")], keyFile)).toEqual({
      url: "https://gw.example/v1",
      format: "openai",
      keyFile: "/secrets/gw1.bin",
    });
    expect(cloudGatewayEndpoint("gw1", [gateway("anthropic")], keyFile)).toEqual({
      url: "https://gw.example",
      format: "anthropic",
      keyFile: "/secrets/gw1.bin",
    });
  });

  it("refuses, with the reason, a gateway Engine would refuse or one with no key", () => {
    const at = (url: string) => [{ ...gateway("openai"), url }];
    const refusal = (gateways: ReadonlyArray<CustomGatewaySummary>, id = "gw1") => {
      const made = cloudGatewayEndpoint(id, gateways, keyFile);
      return "refused" in made ? made.refused : null;
    };
    expect(refusal(at("http://gw.example/v1"))).toBe(
      "Team GW doesn’t use https, so a cloud task can’t send its key to it. Run the task on this computer.",
    );
    expect(refusal(at("https://gw.example:8443/v1"))).toBe(
      "Team GW isn’t on port 443, the only port a cloud task can reach. Run the task on this computer.",
    );
    expect(refusal(at("https://192.168.1.4/v1"))).toBe(
      "Team GW is on a private network, which a cloud task can’t reach. Run the task on this computer.",
    );
    expect(refusal([gateway("openai", false)])).toBe(
      "Team GW has no key saved, so a cloud task can’t use it. Add its key in Providers.",
    );
    expect(refusal([gateway("openai")], "gone")).toBe(
      "That gateway is no longer in Providers, so nothing was submitted.",
    );
  });
});

describe("workerGatewayChoice", () => {
  it("gives Claude Code the gateway's origin and the others its /v1", () => {
    expect(
      workerGatewayChoice({ tool: "claude", gateway: pick }, [gateway("anthropic")], keyFile),
    ).toEqual({ url: "https://gw.example", keyFile: "/secrets/gw1.bin", model: "m-large" });
    expect(
      workerGatewayChoice({ tool: "codex", gateway: pick }, [gateway("openai", false)], keyFile),
    ).toEqual({ url: "https://gw.example/v1", keyFile: null, model: "m-large" });
    expect(
      workerGatewayChoice({ tool: "pi", gateway: pick }, [gateway("openai")], keyFile),
    ).toEqual({ url: "https://gw.example/v1", keyFile: "/secrets/gw1.bin", model: "m-large" });
    // Engine's antigravity_base_url is Gemini's own base: the origin, no /v1.
    expect(
      workerGatewayChoice({ tool: "antigravity", gateway: pick }, [gateway("both")], keyFile),
    ).toEqual({ url: "https://gw.example", keyFile: "/secrets/gw1.bin", model: "m-large" });
  });

  it("refuses a gateway of the wrong format, a model it does not offer, and one that is gone", () => {
    const refused = (choice: object) => "refused" in choice;
    expect(
      refused(
        workerGatewayChoice({ tool: "codex", gateway: pick }, [gateway("anthropic")], keyFile),
      ),
    ).toBe(true);
    expect(
      refused(
        workerGatewayChoice(
          { tool: "codex", gateway: { id: "gw1", model: "other" } },
          [gateway("openai")],
          keyFile,
        ),
      ),
    ).toBe(true);
    expect(refused(workerGatewayChoice({ tool: "codex", gateway: pick }, [], keyFile))).toBe(true);
    expect(
      refused(workerGatewayChoice({ tool: "pi", gateway: pick }, [gateway("anthropic")], keyFile)),
    ).toBe(true);
    for (const format of ["openai", "anthropic"] as const) {
      expect(
        refused(
          workerGatewayChoice({ tool: "antigravity", gateway: pick }, [gateway(format)], keyFile),
        ),
      ).toBe(true);
    }
  });

  it("keeps older gateway choices when reading a record without Pi", () => {
    const old = '{"claude":"gw1","codex":null,"opencode":"gw2"}';
    expect(readWorkerGatewayRecord(old)).toEqual({
      claude: "gw1",
      codex: null,
      opencode: "gw2",
      pi: null,
      antigravity: null,
    });
    const chosen = { ...readWorkerGatewayRecord(old), pi: "gw3" };
    expect(readWorkerGatewayRecord(workerGatewayRecordText(chosen))).toEqual(chosen);
    expect(readWorkerGatewayRecord("invalid")).toEqual({
      claude: null,
      codex: null,
      opencode: null,
      pi: null,
      antigravity: null,
    });
  });
});

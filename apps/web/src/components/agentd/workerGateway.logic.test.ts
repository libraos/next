import type { AgentdWorkerGateway } from "@t3tools/contracts/agentd";
import type { CustomGatewaySummary } from "@t3tools/contracts/customGateway";
import { expect, it } from "vite-plus/test";

import { workerGatewayNow } from "./workerGateway.logic";

const gateway: CustomGatewaySummary = {
  id: "gw1",
  name: "Company",
  url: "https://gateway.example/v1",
  format: "both",
  hasKey: true,
  modelCount: 1,
  models: ["worker-model"],
  hiddenModels: [],
  mediaModels: [],
  agents: ["claude", "codex", "opencode", "pi", "antigravity"],
};
const setting: AgentdWorkerGateway = {
  supported: true,
  models: {
    claude: "worker-model",
    codex: "worker-model",
    opencode: "worker-model",
    pi: "worker-model",
    antigravity: "worker-model",
  },
  chosen: { claude: "gw1", codex: "gw1", opencode: "gw1", pi: "gw1", antigravity: "gw1" },
};

it("reads Pi, opencode and Antigravity gateway choices without a login check, while excluding removed or incompatible gateways", () => {
  for (const worker of ["pi", "opencode", "antigravity"] as const) {
    expect(workerGatewayNow(worker, setting, [gateway], [])).toEqual(gateway);
    expect(workerGatewayNow(worker, setting, [], [])).toBeNull();
  }
  expect(workerGatewayNow("pi", setting, [{ ...gateway, format: "anthropic" }], [])).toBeNull();
  // Only a gateway in both formats serves Gemini, so Antigravity never takes a one-format one.
  for (const format of ["openai", "anthropic"] as const) {
    expect(workerGatewayNow("antigravity", setting, [{ ...gateway, format }], [])).toBeNull();
  }
});

it.each(["claude", "codex"] as const)(
  "keeps %s's saved gateway only while Engine still reports its URL",
  (worker) => {
    expect(workerGatewayNow(worker, setting, [gateway], [])).toBeNull();
    const check = {
      id: `${worker}-login`,
      status: "pass",
      fix: null,
      detail: `workers use https://gateway.example${worker === "claude" ? "" : "/v1"} (gateway)`,
    };
    expect(workerGatewayNow(worker, setting, [gateway], [check])).toEqual(gateway);
    expect(
      workerGatewayNow(
        worker,
        setting,
        [gateway],
        [{ ...check, detail: "signed in with own login" }],
      ),
    ).toBeNull();
  },
);

import type { ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { runsAThread, withCloudGateway } from "./cloudGateway.logic";

const provider = (instanceId: string, enabled = true) =>
  ({ instanceId, driver: "claudeAgent", enabled, models: [] }) as unknown as ServerProvider;

const OPENCODE = provider("opencode");
const LIBRAOS_CLAUDE = provider("libraosClaude");
const LIBRAOS_CODEX = provider("libraosCodex");
const HERE = [provider("codex"), LIBRAOS_CLAUDE, LIBRAOS_CODEX, provider("libraosPi", false)];

describe("the LibraOS models a Cloud workspace offers (core#2078)", () => {
  it("adds this computer's Gateway agents to a workspace without them, and names them borrowed", () => {
    const { providers, borrowed } = withCloudGateway([OPENCODE], HERE);
    expect(providers).toEqual([OPENCODE, LIBRAOS_CLAUDE, LIBRAOS_CODEX]);
    expect([...borrowed]).toEqual(["libraosClaude", "libraosCodex"]);
  });

  it("leaves a workspace with its own Gateway agents, any other machine, and one not read yet", () => {
    const own = [OPENCODE, provider("libraosOpencode")];
    for (const [machine, here] of [
      [own, HERE],
      [[OPENCODE], undefined],
      [[], HERE],
      [[OPENCODE], [provider("codex")]],
    ] as const) {
      const offered = withCloudGateway(machine, here);
      expect(offered.providers).toBe(machine);
      expect(offered.borrowed.size).toBe(0);
    }
  });

  it("restarts no server that runs a thread", () => {
    expect(runsAThread([{ status: "idle" }, { status: "completed" }])).toBe(false);
    expect(runsAThread([{ status: "idle" }, { status: "running" }])).toBe(true);
    expect(runsAThread([{ status: "waiting" }])).toBe(true);
  });
});

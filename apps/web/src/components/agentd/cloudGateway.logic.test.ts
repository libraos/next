import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import {
  enterpriseRefusesDraftModel,
  ownGatewayLacks,
  runsAThread,
  withCloudGateway,
} from "./cloudGateway.logic";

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
    // On the person's own gateway its server lists that gateway's agents, never LibraOS's (core#2138).
    const ownGateway = [OPENCODE, provider("gw-workspace-claude")];
    for (const [machine, here] of [
      [own, HERE],
      [ownGateway, HERE],
      [[OPENCODE], undefined],
      [[], HERE],
      [[OPENCODE], [provider("codex")]],
    ] as const) {
      const offered = withCloudGateway(machine, here);
      expect(offered.providers).toBe(machine);
      expect(offered.borrowed.size).toBe(0);
    }
  });

  it("names what a workspace on its own gateway will never have, and nothing on any other machine", () => {
    const ownGateway = [OPENCODE, provider("gw-workspace-claude")];
    expect(ownGatewayLacks(ownGateway, ["opencode", "gw-workspace-claude"])).toBeNull();
    expect(ownGatewayLacks(ownGateway, ["codex", "libraosClaude"])).toBe("libraos");
    expect(ownGatewayLacks(ownGateway, ["codex"])).toBe("other");
    expect(ownGatewayLacks([OPENCODE], ["libraosClaude"])).toBeNull();
  });

  it("restarts no server that runs a thread", () => {
    expect(runsAThread([{ status: "idle" }, { status: "completed" }])).toBe(false);
    expect(runsAThread([{ status: "idle" }, { status: "running" }])).toBe(true);
    expect(runsAThread([{ status: "waiting" }])).toBe(true);
  });
});

describe("a new draft's model Enterprise refuses (cloud#909)", () => {
  const listing = (instanceId: string, slugs: ReadonlyArray<string>) => ({
    instanceId: instanceId as ServerProvider["instanceId"],
    models: slugs.map((slug) => ({ slug })) as unknown as ServerProvider["models"],
  });
  const claudeCode = listing("libraosClaude", ["claude-opus-5-5", "anthropic/claude-opus-5-5"]);
  const draft = { enterprise: true, threadStarted: false, provider: claudeCode };

  it("blocks GPT saved on Claude Code, Claude on Codex and either on Pi before the first send", () => {
    expect(enterpriseRefusesDraftModel({ ...draft, model: "openai/gpt-5.5" })).toBe(true);
    const codex = listing("libraosCodex", ["gpt-5.5", "openai/gpt-5.5"]);
    expect(
      enterpriseRefusesDraftModel({
        ...draft,
        provider: codex,
        model: "anthropic/claude-opus-5-5",
      }),
    ).toBe(true);
    const pi = listing("libraosPi", ["libraos/Qwen/Qwen3.5-Plus"]);
    for (const model of ["libraos/anthropic/claude-opus-5-5", "libraos/openai/gpt-5.5"]) {
      expect(enterpriseRefusesDraftModel({ ...draft, provider: pi, model }), model).toBe(true);
    }
  });

  it("leaves the agent's own family, other families, a started thread and any plan but Enterprise", () => {
    for (const model of ["anthropic/claude-opus-5-5", "claude-opus-5-5", "Qwen/Qwen3.5-Plus"]) {
      expect(enterpriseRefusesDraftModel({ ...draft, model }), model).toBe(false);
    }
    const gpt = "openai/gpt-5.5";
    expect(enterpriseRefusesDraftModel({ ...draft, threadStarted: true, model: gpt })).toBe(false);
    for (const enterprise of [false, undefined]) {
      expect(enterpriseRefusesDraftModel({ ...draft, enterprise, model: gpt })).toBe(false);
    }
    // A list that still has it is the server's word; and a provider of the user's own is theirs.
    const unsplit = listing("libraosClaude", ["anthropic/claude-opus-5-5", gpt]);
    expect(enterpriseRefusesDraftModel({ ...draft, provider: unsplit, model: gpt })).toBe(false);
    const own = listing("claudeAgent", []);
    expect(enterpriseRefusesDraftModel({ ...draft, provider: own, model: gpt })).toBe(false);
    expect(enterpriseRefusesDraftModel({ ...draft, provider: undefined, model: gpt })).toBe(false);
  });
});

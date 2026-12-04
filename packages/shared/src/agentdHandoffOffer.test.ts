import { describe, expect, it } from "@effect/vitest";

import {
  agentdHandoffOffersEqual,
  isAgentdHandoffOfferTool,
  readAgentdHandoffOffer,
} from "./agentdHandoffOffer.ts";
import { agentdHandoffFromToolItem, compactDynamicToolOutput } from "./toolOutput.ts";

describe("isAgentdHandoffOfferTool", () => {
  it("knows each harness's name for Engine's offer tool", () => {
    expect(isAgentdHandoffOfferTool("mcp__agentd__handoff_offer")).toBe(true);
    expect(isAgentdHandoffOfferTool("agentd.handoff_offer")).toBe(true);
    expect(isAgentdHandoffOfferTool("agentd_handoff_offer")).toBe(true);
    expect(isAgentdHandoffOfferTool("mcp::agentd::handoff_offer")).toBe(false);
    expect(isAgentdHandoffOfferTool("libraos-engine.handoff_offer")).toBe(true);
    expect(isAgentdHandoffOfferTool("handoff_offer")).toBe(true);
    expect(isAgentdHandoffOfferTool("mcp__agentd__handoff_show")).toBe(false);
    expect(isAgentdHandoffOfferTool("mcp__weather__handoff_offer")).toBe(false);
    expect(isAgentdHandoffOfferTool("weather_handoff_offer")).toBe(false);
    expect(isAgentdHandoffOfferTool(null)).toBe(false);
  });
});

describe("readAgentdHandoffOffer", () => {
  it("reads the id, placement and route of Engine's answer", () => {
    expect(
      readAgentdHandoffOffer({
        handoff: "hof-c357b80b83",
        state: "offered",
        placement: "local",
        route_reason: "github_not_ready",
        route: { install_url: "https://github.com/apps/x/installations/new" },
      }),
    ).toEqual({
      id: "hof-c357b80b83",
      placement: "local",
      routeReason: "github_not_ready",
      installUrl: "https://github.com/apps/x/installations/new",
    });
  });

  it("reads today's answer, which names only the task", () => {
    expect(readAgentdHandoffOffer({ handoff: "hof-2a96c88e69" })).toEqual({ id: "hof-2a96c88e69" });
    expect(readAgentdHandoffOffer({ id: "hof-2a96c88e69", to: "cloud" })).toEqual({
      id: "hof-2a96c88e69",
      placement: "cloud",
    });
  });

  it("leaves a team member's offer without the owner's money pages", () => {
    expect(
      readAgentdHandoffOffer({
        handoff: "hof-2a96c88e69",
        placement: "local",
        route_reason: "member_limit",
        route: {
          member: true,
          admin: { name: "Ada", email: "ada@example.com" },
          upgrade_url: "https://console.example.com/upgrade",
          credits_url: "https://console.example.com/credits",
        },
      }),
    ).toEqual({
      id: "hof-2a96c88e69",
      placement: "local",
      routeReason: "member_limit",
      member: true,
      adminName: "Ada",
      adminEmail: "ada@example.com",
    });
  });

  it("refuses what is not a task id and links that are not https", () => {
    expect(readAgentdHandoffOffer({ handoff: "rm -rf" })).toBeUndefined();
    expect(readAgentdHandoffOffer("hof-2a96c88e69")).toBeUndefined();
    expect(
      readAgentdHandoffOffer({ handoff: "hof-2a96c88e69", upgrade_url: "javascript:alert(1)" }),
    ).toEqual({ id: "hof-2a96c88e69" });
  });

  it("reads back the fields a compacted output carries", () => {
    const offer = { id: "hof-2a96c88e69", placement: "cloud" as const };
    expect(readAgentdHandoffOffer({ agentdHandoff: offer })).toEqual(offer);
    expect(agentdHandoffOffersEqual(offer, { ...offer })).toBe(true);
    expect(agentdHandoffOffersEqual(offer, { id: offer.id })).toBe(false);
  });
});

describe("agentdHandoffFromToolItem", () => {
  const raw = [
    { type: "text", text: JSON.stringify({ handoff: "hof-c357b80b83", state: "offered" }) },
  ];

  it("finds the task in a Claude MCP result and keeps it on the wire", () => {
    const toolName = "mcp__agentd__handoff_offer";
    expect(agentdHandoffFromToolItem({ toolName, output: raw })).toEqual({ id: "hof-c357b80b83" });
    const wire = compactDynamicToolOutput(raw, toolName);
    expect(wire?.agentdHandoff).toEqual({ id: "hof-c357b80b83" });
    expect(agentdHandoffFromToolItem({ toolName, output: wire })).toEqual({ id: "hof-c357b80b83" });
  });

  // OpenCode names an MCP tool `<server>_<tool>` and its adapter keeps that name and the raw text.
  it("finds the task in an OpenCode result and keeps it on the wire", () => {
    const toolName = "agentd_handoff_offer";
    const output = JSON.stringify({ handoff: "hof-c357b80b83", state: "offered" });
    expect(agentdHandoffFromToolItem({ toolName, output })).toEqual({ id: "hof-c357b80b83" });
    expect(agentdHandoffFromToolItem({ toolName, output: raw })).toEqual({ id: "hof-c357b80b83" });
    const wire = compactDynamicToolOutput(output, toolName);
    expect(wire?.agentdHandoff).toEqual({ id: "hof-c357b80b83" });
    expect(agentdHandoffFromToolItem({ toolName, output: wire })).toEqual({ id: "hof-c357b80b83" });
  });

  it("finds nothing for a failed offer or another tool", () => {
    expect(
      agentdHandoffFromToolItem({
        toolName: "mcp__agentd__handoff_offer",
        output: { isError: true, content: raw },
      }),
    ).toBeUndefined();
    expect(agentdHandoffFromToolItem({ toolName: "mcp__agentd__handoff_show", output: raw })).toBe(
      undefined,
    );
  });
});

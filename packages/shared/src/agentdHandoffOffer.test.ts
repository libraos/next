import { describe, expect, it } from "@effect/vitest";

import {
  agentdHandoffOffersEqual,
  isAgentdHandoffOfferTool,
  isAgentdOfferWrapperTool,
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

  it("reads GitHub's refusal code from the route detail of a task kept here", () => {
    const answer = (detail: string, reason = "github_not_ready") =>
      readAgentdHandoffOffer({
        handoff: "hof-c357b80b83",
        placement: "local",
        route_reason: reason,
        route_detail: detail,
      })?.githubRefusal;
    expect(answer("not_found: Cloud Workers couldn't find acme/app. Nothing was held")).toBe(
      "not_found",
    );
    expect(answer("repository_not_installed: the Cloud Workers GitHub App is not installed")).toBe(
      "app_not_installed",
    );
    expect(answer("rm -rf: no")).toBeUndefined();
    expect(answer("not_found: …", "no_credit")).toBeUndefined();
    const compact = { agentdHandoff: { id: "hof-c357b80b83", routeReason: "github_not_ready" } };
    expect(
      readAgentdHandoffOffer({
        agentdHandoff: { ...compact.agentdHandoff, githubRefusal: "not_found" },
      })?.githubRefusal,
    ).toBe("not_found");
    expect(
      readAgentdHandoffOffer({ agentdHandoff: { ...compact.agentdHandoff, githubRefusal: "x" } }),
    ).toEqual(compact.agentdHandoff);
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

describe("isAgentdOfferWrapperTool", () => {
  it("knows Engine's tools_more under each harness's name, and Code Mode scripts", () => {
    expect(isAgentdOfferWrapperTool("mcp__agentd__tools_more")).toBe(true);
    expect(isAgentdOfferWrapperTool("agentd.tools_more")).toBe(true);
    expect(isAgentdOfferWrapperTool("agentd_tools_more")).toBe(true);
    expect(isAgentdOfferWrapperTool("exec")).toBe(true);
    expect(isAgentdOfferWrapperTool("execute")).toBe(true);
    expect(isAgentdOfferWrapperTool("mcp__weather__tools_more")).toBe(false);
    expect(isAgentdOfferWrapperTool("exec_command")).toBe(false);
    expect(isAgentdOfferWrapperTool(undefined)).toBe(false);
  });
});

describe("agentdHandoffFromToolItem through a wrapper", () => {
  // Engine's answer to the offer Codex made in the field test, trimmed.
  const answer = {
    handoff: "hof-0c0616a4b1",
    state: "offered",
    placement: "local",
    route_reason: "needs_local",
    route_setting: "auto",
    credits_url: "https://console.example.com/credits",
  };
  const offer = {
    id: "hof-0c0616a4b1",
    placement: "local",
    routeReason: "needs_local",
    creditsUrl: "https://console.example.com/credits",
  };
  const mcpResult = (data: unknown) => ({
    content: [{ type: "text", text: JSON.stringify(data) }],
    isError: false,
  });
  // Codex Code Mode: `text(r)` prints the MCP result after the script's header.
  const exec = (...printed: unknown[]) => [
    { type: "inputText", text: "Script completed\nWall time 0.3 seconds\nOutput:\n" },
    ...printed.map((data) => ({ type: "inputText", text: JSON.stringify(data) })),
  ];

  it("finds the task in a Codex Code Mode script's output and keeps it on the wire", () => {
    const output = exec(mcpResult(answer));
    expect(agentdHandoffFromToolItem({ toolName: "exec", output })).toEqual(offer);
    const wire = compactDynamicToolOutput(output, "exec");
    expect(wire?.agentdHandoff).toEqual(offer);
    expect(agentdHandoffFromToolItem({ toolName: "exec", output: wire })).toEqual(offer);
  });

  it("finds the answer after other printed results", () => {
    const output = exec(mcpResult({ tools: [{ name: "handoff_offer" }] }), mcpResult(answer));
    expect(agentdHandoffFromToolItem({ toolName: "exec", output })).toEqual(offer);
  });

  it("finds the task in a tools_more call from Claude, Codex or OpenCode", () => {
    const content = mcpResult(answer).content;
    for (const toolName of ["mcp__agentd__tools_more", "agentd.tools_more", "agentd_tools_more"]) {
      expect(agentdHandoffFromToolItem({ toolName, output: content })).toEqual(offer);
    }
    expect(
      agentdHandoffFromToolItem({ toolName: "agentd_tools_more", output: JSON.stringify(answer) }),
    ).toEqual(offer);
  });

  it("finds nothing in a tools_more listing, another tool's answer or a failed call", () => {
    const listing = mcpResult({ tools: [{ name: "handoff_offer", description: "hof-… ids" }] });
    const claim = mcpResult({ handoff: "hof-0c0616a4b1", body: { goal: "x" }, won: true });
    const pin = mcpResult({ pin: "pin-1", handoff: "hof-0c0616a4b1" });
    for (const output of [listing, claim, pin, { ...mcpResult(answer), isError: true }]) {
      expect(
        agentdHandoffFromToolItem({ toolName: "mcp__agentd__tools_more", output }),
      ).toBeUndefined();
      expect(agentdHandoffFromToolItem({ toolName: "exec", output: exec(output) })).toBeUndefined();
    }
    expect(
      agentdHandoffFromToolItem({ toolName: "exec_command", output: exec(mcpResult(answer)) }),
    ).toBeUndefined();
  });
});

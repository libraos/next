import type { AgentdWorkerProvider } from "@t3tools/contracts/agentd";
import { describe, expect, it } from "vite-plus/test";

import { providerActionFor } from "./workerProviders.logic";

const unbound: AgentdWorkerProvider = {
  tool: "codex",
  origin: null,
  hasKeyFile: false,
  usable: false,
  keyProblem: null,
  requests: [],
};
const requested: AgentdWorkerProvider = {
  ...unbound,
  origin: "https://old.example.com",
  usable: true,
  requests: [
    {
      approval: "apr-1",
      url: "https://new.example.com/v1",
      origin: "https://new.example.com",
      keyFile: "/keys/codex",
      requester: "bob",
    },
  ],
};

describe("providerActionFor", () => {
  it("approves exactly the request shown, with the key only when one was typed", () => {
    expect(providerActionFor(requested, "always", "", "")).toEqual({
      action: "approve",
      id: "apr-1",
      tool: "codex",
      url: "https://new.example.com/v1",
      shownKeyFile: "/keys/codex",
    });
    expect(providerActionFor(requested, "always", "https://typed.example.com", "k-1")).toEqual({
      action: "approve",
      id: "apr-1",
      tool: "codex",
      url: "https://new.example.com/v1",
      shownKeyFile: "/keys/codex",
      key: "k-1",
    });
  });

  it("binds a typed endpoint when nothing is requested", () => {
    expect(providerActionFor(unbound, "always", "", "k-1")).toBeNull();
    expect(providerActionFor(unbound, "always", " https://gw.example.com/v1 ", "k-1")).toEqual({
      action: "bind",
      tool: "codex",
      url: "https://gw.example.com/v1",
      key: "k-1",
    });
  });

  it("turns a request down on Ask again, and revokes only what is bound", () => {
    expect(providerActionFor(requested, "ask", "", "")).toEqual({ action: "cancel", id: "apr-1" });
    expect(providerActionFor(unbound, "ask", "", "")).toBeNull();
    expect(providerActionFor(requested, "revoke", "", "")).toEqual({
      action: "revoke",
      tool: "codex",
    });
    expect(providerActionFor(unbound, "revoke", "", "")).toBeNull();
  });
});

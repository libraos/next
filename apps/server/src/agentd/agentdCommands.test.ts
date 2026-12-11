import { describe, expect, it } from "@effect/vitest";

import { agentdArgs } from "./agentdCommands.ts";

describe("agentdArgs.new on an SSH host", () => {
  const input = {
    goal: "Fix export",
    accept: [],
    check: null,
    worker: "claude" as const,
    budget: "30m",
    cwd: "/work/app",
    issue: null,
  };

  it("adds --to ssh:NAME before --no-start", () => {
    expect(agentdArgs.new({ ...input, target: "ssh:box" }).slice(-3)).toEqual([
      "--to",
      "ssh:box",
      "--no-start",
    ]);
    expect(agentdArgs.new(input)).not.toContain("--to");
  });

  it("refuses a target that isn't an SSH host name", () => {
    for (const target of ["ssh:Box", "ssh:", "ssh:box;rm", "device:box", "ssh:-box"])
      expect(() => agentdArgs.new({ ...input, target })).toThrow();
  });
});

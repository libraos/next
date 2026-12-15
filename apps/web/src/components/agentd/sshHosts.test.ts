import { describe, expect, it } from "vite-plus/test";

import { sshHostAddress, sshTargets, sshTaskBudget } from "./sshHosts";

const BOX = {
  name: "box",
  user: "ann",
  host: "box.example.com",
  port: 22,
  lastConnect: null,
  refused: null,
};

describe("sshTargets", () => {
  it("finds the chosen host, and names one Engine no longer lists", () => {
    const read = { supported: true, hosts: [BOX] };
    expect(sshTargets(read, "ssh:box")).toMatchObject({ chosen: BOX, missing: null });
    expect(sshTargets(read, "ssh:old")).toMatchObject({ chosen: null, missing: "old" });
    expect(sshTargets(read, null)).toMatchObject({ chosen: null, missing: null, wanted: null });
  });

  it("never chooses a host the team's policy refuses, and says why", () => {
    const read = { supported: true, hosts: [{ ...BOX, refused: "not allowed by your team" }] };
    expect(sshTargets(read, "ssh:box")).toMatchObject({
      chosen: null,
      missing: null,
      refused: { name: "box", why: "not allowed by your team" },
    });
  });

  it("says nothing until the list is read, and lists none for an older Engine", () => {
    expect(sshTargets(null, "ssh:box")).toMatchObject({
      chosen: null,
      missing: null,
      wanted: "box",
    });
    expect(sshTargets({ supported: false, hosts: [BOX] }, "ssh:box")).toMatchObject({
      supported: false,
      hosts: [],
      missing: "box",
    });
  });
});

describe("sshTaskBudget", () => {
  it("keeps the minutes and drops a dollar cap", () => {
    expect(sshTaskBudget("45m,$3")).toBe("45m");
    expect(sshTaskBudget("90m")).toBe("90m");
    expect(sshTaskBudget("$5")).toBeNull();
  });
});

it("shows the port only when it isn't 22", () => {
  expect(sshHostAddress(BOX)).toBe("ann@box.example.com");
  expect(sshHostAddress({ ...BOX, port: 2222 })).toBe("ann@box.example.com:2222");
});

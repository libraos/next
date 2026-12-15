import { describe, expect, it } from "vite-plus/test";

import { accountInitials, sidebarAccount } from "./sidebarAccount.logic";

describe("accountInitials", () => {
  it("takes one letter from each of two name parts", () => {
    expect(accountInitials("jarod.zhao@example.com")).toBe("JZ");
    expect(accountInitials("ada_lovelace+work@example.com")).toBe("AL");
  });

  it("takes the first two letters of a single name", () => {
    expect(accountInitials("ada@example.com")).toBe("AD");
    expect(accountInitials("x@example.com")).toBe("X");
  });

  it("keeps a letter outside the Basic Multilingual Plane whole", () => {
    expect(accountInitials("𝒜da@example.com")).toBe("𝒜D");
  });

  it("never returns an empty avatar", () => {
    expect(accountInitials("@example.com")).toBe("?");
  });
});

describe("sidebarAccount", () => {
  const account = { email: "jarod.zhao@example.com", workspace: "Nebula" };

  it("claims nothing before the status is read, or where it cannot be", () => {
    expect(sidebarAccount({ kind: "checking" }, null)).toEqual({ kind: "checking" });
    expect(sidebarAccount(null, null)).toEqual({ kind: "unavailable" });
    expect(sidebarAccount({ kind: "failed", error: "offline" }, account)).toEqual({
      kind: "unavailable",
    });
  });

  it("is signed out while no key is connected", () => {
    expect(sidebarAccount({ kind: "signedOut" }, null)).toEqual({ kind: "signedOut" });
  });

  it("names no account for a pasted key, or a sign-in that gave no email", () => {
    expect(sidebarAccount({ kind: "connected" }, null)).toEqual({
      kind: "apiKey",
      rejected: false,
    });
    expect(sidebarAccount({ kind: "connected" }, { email: " ", workspace: "Nebula" })).toEqual({
      kind: "unnamed",
      rejected: false,
    });
  });

  it("labels the account with its workspace", () => {
    expect(sidebarAccount({ kind: "connected" }, account)).toEqual({
      kind: "account",
      email: "jarod.zhao@example.com",
      initials: "JZ",
      label: "Nebula",
      rejected: false,
    });
  });

  it("falls back to the email's name when the workspace only repeats the email", () => {
    expect(
      sidebarAccount(
        { kind: "connected" },
        { email: "ada@example.com", workspace: "ADA@example.com" },
      ),
    ).toMatchObject({ kind: "account", label: "ada" });
  });

  it("keeps naming the account whose key the Gateway refuses", () => {
    expect(sidebarAccount({ kind: "rejected", reason: "revoked" }, account)).toMatchObject({
      kind: "account",
      email: "jarod.zhao@example.com",
      rejected: true,
    });
  });
});

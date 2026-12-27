import type {
  LibraosTeam,
  LibraosTeamAccount,
  LibraosTeamPerson,
} from "@t3tools/contracts/libraosTeams";
import { describe, expect, it } from "vite-plus/test";

import {
  canOpenTeam,
  inviteButtonLabel,
  inviteLinksText,
  isPersonalAccount,
  showsAllTeams,
  showsTeamSpend,
} from "./libraosTeams.logic";

const own = (plan: string, extra: Partial<LibraosTeamAccount> = {}) => ({
  group: "own" as const,
  role: "owner" as const,
  plan,
  ...extra,
});

const person = (role: LibraosTeamPerson["role"]): LibraosTeamPerson => ({
  id: role === "owner" ? "owner" : `p_${role}`,
  email: `${role}@example.com`,
  role,
  billingOnly: false,
  spendUsd: null,
  usedPercent: null,
  limitPercent: null,
  limitDefault: false,
});

const nobody: Pick<LibraosTeam, "people" | "invites"> = { people: [person("owner")], invites: [] };

describe("isPersonalAccount", () => {
  it("is the person's own account on a plan that is not Team, with nobody in it", () => {
    expect(isPersonalAccount(own("Plus"), nobody)).toBe(true);
    expect(isPersonalAccount(own("Pro"), { people: [], invites: [] })).toBe(true);
    expect(isPersonalAccount(own(""), nobody)).toBe(true);
  });

  it("is a Team on a Team or Enterprise plan, even with nobody in it", () => {
    expect(isPersonalAccount(own("Team"), nobody)).toBe(false);
    expect(isPersonalAccount(own("team (annual)"), nobody)).toBe(false);
    expect(isPersonalAccount(own("Teams"), nobody)).toBe(false);
    expect(isPersonalAccount(own("Enterprise"), nobody)).toBe(false);
  });

  it("is a Team with a Member, a Viewer or a pending invite in it", () => {
    expect(
      isPersonalAccount(own("Plus"), { ...nobody, people: [person("owner"), person("member")] }),
    ).toBe(false);
    expect(
      isPersonalAccount(own("Plus"), { ...nobody, people: [person("owner"), person("viewer")] }),
    ).toBe(false);
    expect(
      isPersonalAccount(own("Plus"), {
        ...nobody,
        invites: [
          {
            id: "i1",
            email: "a@x.com",
            role: "viewer",
            expiresAt: "2027-01-01T00:00:00Z",
            byLink: false,
          },
        ],
      }),
    ).toBe(false);
  });

  it("is never someone else's account", () => {
    expect(isPersonalAccount(own("Plus", { group: "managed" }), nobody)).toBe(false);
    expect(isPersonalAccount(own("Plus", { group: "viewer", role: "viewer" }), nobody)).toBe(false);
    expect(isPersonalAccount(own("Plus", { group: "member", role: "member" }), nobody)).toBe(false);
  });
});

const account = (
  role: LibraosTeamAccount["role"],
  group: LibraosTeamAccount["group"],
): LibraosTeamAccount => ({
  accountId: `acc_${group}_${role}`,
  name: `${group} ${role}`,
  role,
  group,
  billingOnly: group === "managed",
  canUseModels: role !== "viewer" && group !== "managed",
  plan: "Team",
  status: "ok",
  current: false,
});

describe("showsAllTeams", () => {
  it("is for two or more teams", () => {
    expect(showsAllTeams([account("owner", "own"), account("member", "member")])).toBe(true);
    expect(showsAllTeams([account("member", "member"), account("viewer", "viewer")])).toBe(true);
  });

  it("is for one team the person owns or views", () => {
    expect(showsAllTeams([account("owner", "managed")])).toBe(true);
    expect(showsAllTeams([account("viewer", "viewer")])).toBe(true);
  });

  it("is not for a Member's only team, the person's own account alone, or no teams read", () => {
    expect(showsAllTeams([account("member", "member")])).toBe(false);
    expect(showsAllTeams([account("owner", "own")])).toBe(false);
    expect(showsAllTeams([])).toBe(false);
    expect(showsAllTeams(null)).toBe(false);
  });
});

describe("canOpenTeam", () => {
  const ownTeam = { ...account("owner", "own"), current: true };

  it("is Console's word when All teams carries it", () => {
    expect(canOpenTeam(ownTeam, { canOpenTeam: true })).toBe(true);
    expect(canOpenTeam(ownTeam, { canOpenTeam: false })).toBe(false);
    expect(canOpenTeam({ ...ownTeam, plan: "Plus" }, { canOpenTeam: true })).toBe(true);
    expect(canOpenTeam(null, { canOpenTeam: true })).toBe(true);
  });

  it("without it, is the person's own account in use, on Team or Enterprise and paid up", () => {
    for (const summary of [{}, null, undefined]) {
      expect(canOpenTeam(ownTeam, summary)).toBe(true);
      expect(canOpenTeam({ ...ownTeam, plan: "team (annual)" }, summary)).toBe(true);
      expect(canOpenTeam({ ...ownTeam, plan: "Enterprise" }, summary)).toBe(true);
      expect(canOpenTeam({ ...ownTeam, plan: "Plus" }, summary)).toBe(false);
      expect(
        canOpenTeam({ ...ownTeam, plan: "Enterprise", status: "payment_failed" }, summary),
      ).toBe(false);
      expect(canOpenTeam({ ...ownTeam, plan: "" }, summary)).toBe(false);
      expect(canOpenTeam({ ...ownTeam, status: "payment_failed" }, summary)).toBe(false);
      expect(canOpenTeam(account("owner", "managed"), summary)).toBe(false);
      expect(canOpenTeam(account("member", "member"), summary)).toBe(false);
      expect(canOpenTeam(account("viewer", "viewer"), summary)).toBe(false);
      expect(canOpenTeam(null, summary)).toBe(false);
    }
  });
});

describe("showsTeamSpend", () => {
  it("shows an owner and a Viewer the team's spend, never a Member", () => {
    expect(showsTeamSpend({ role: "owner" })).toBe(true);
    expect(showsTeamSpend({ role: "viewer" })).toBe(true);
    expect(showsTeamSpend({ role: "member" })).toBe(false);
  });
});

describe("inviteButtonLabel", () => {
  it("is singular for one address, or none typed yet, and counts two or more", () => {
    expect(inviteButtonLabel("viewer", 0, false)).toBe("Invite as Viewer");
    expect(inviteButtonLabel("viewer", 1, false)).toBe("Invite as Viewer");
    expect(inviteButtonLabel("viewer", 3, false)).toBe("Invite 3 as Viewers");
    expect(inviteButtonLabel("member", 1, false)).toBe("Invite as Member");
    expect(inviteButtonLabel("member", 2, false)).toBe("Invite 2 as Members");
  });

  it("generates links instead when the Team sends invites as links", () => {
    expect(inviteButtonLabel("member", 0, true)).toBe("Generate invite link");
    expect(inviteButtonLabel("viewer", 1, true)).toBe("Generate invite link");
    expect(inviteButtonLabel("viewer", 2, true)).toBe("Generate 2 invite links");
  });
});

describe("inviteLinksText", () => {
  it("is one email<TAB>link line for each invite that has its link", () => {
    expect(
      inviteLinksText([
        { email: "a@x.com", inviteUrl: "https://console.libraos.com/team/join?token=a" },
        { email: "lost@x.com", inviteUrl: null },
        { email: "b@x.com", inviteUrl: "https://console.libraos.com/team/join?token=b" },
      ]),
    ).toBe(
      "a@x.com\thttps://console.libraos.com/team/join?token=a\nb@x.com\thttps://console.libraos.com/team/join?token=b",
    );
    expect(inviteLinksText([])).toBe("");
  });
});

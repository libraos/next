import type {
  LibraosCompanyGateway,
  LibraosGatewayCredits,
} from "@t3tools/contracts/libraosGateway";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { choiceFor, type CloudFiles, type RunOnChoice, runOnTargetOf } from "./cloudRun.logic";
import {
  type CompanyCloud,
  companyAccount,
  companyCloudOf,
  rememberedCompany,
  withoutNoCompany,
} from "./companyCloud.logic";

const LIMITS = { perDay: 50, perMonth: 400 };
const ACCOUNT = "company-gateway\njo@example.com\nAcme";
const credits = (gateway?: Partial<LibraosCompanyGateway>): LibraosGatewayCredits => ({
  member: true,
  admin: { name: null, email: null },
  plan: null,
  route: null,
  ...(gateway === undefined
    ? {}
    : { gateway: { url: "https://gateway.example.com", message: "On your gateway.", ...gateway } }),
});

describe("where the company gateway stands", () => {
  const REMEMBERED = { ...LIMITS, origin: "https://gateway.example.com" };
  const cloudOf = (input: Partial<Parameters<typeof companyCloudOf>[0]>) =>
    companyCloudOf({
      account: ACCOUNT,
      expected: true,
      credits: undefined,
      reading: false,
      remembered: undefined,
      ...input,
    });
  const stateOf = (input: Parameters<typeof cloudOf>[0]) => cloudOf(input).state;

  it("keeps an account apart by its email and team, whose id counts and not its name (core#2188)", () => {
    const team = { email: "Jo@example.com", workspace: "Acme" };
    expect(companyAccount(team)).toBe(ACCOUNT);
    const first = companyAccount({ ...team, accountId: "acc_1" });
    expect(companyAccount({ ...team, accountId: "acc_2" })).not.toBe(first);
    expect(companyAccount({ ...team, workspace: "Acme Inc", accountId: "acc_1" })).toBe(first);
  });

  it("follows LibraOS's answer, with its limits and gateway", () => {
    const read = (gateway?: Partial<LibraosCompanyGateway>) =>
      cloudOf({ credits: credits(gateway) });
    expect(read({ setUp: "here", workspaceLimits: LIMITS })).toEqual({
      state: "here",
      account: ACCOUNT,
      limits: LIMITS,
      origin: "https://gateway.example.com",
      problem: null,
    });
    expect(read({ setUp: "pending", workspaceLimits: LIMITS }).state).toBe("pending");
    expect(read({ setUp: { problem: "Busy." }, workspaceLimits: LIMITS })).toMatchObject({
      state: "pending",
      problem: "Busy.",
    });
    // This computer's sign-in is another team's, and nothing there can be used yet (core#2188).
    expect(read({ needsSignIn: true, workspaceLimits: LIMITS })).toEqual({
      state: "signIn",
      account: ACCOUNT,
      limits: LIMITS,
      origin: null,
      problem: null,
    });
    // The person's own gateway key, a company that gets no keys, and no company gateway at all.
    expect(read({}).state).toBe("none");
    expect(read().state).toBe("none");
  });

  it("says that the person's own choice keeps it off this computer, and expects no Cloud then (core#2211)", () => {
    const own = credits({ ownChoice: true });
    const OWN = { state: "none", account: ACCOUNT, ownChoice: true };
    expect(cloudOf({ credits: own })).toEqual(OWN);
    // Also when only the balance says that there is a company gateway, and while it is read again.
    expect(cloudOf({ credits: own, expected: false })).toEqual(OWN);
    expect(cloudOf({ credits: own, reading: true, remembered: null })).toEqual(OWN);
    // A sign-in sets the gateway again: that answer was from before it.
    expect(stateOf({ credits: own, reading: true })).toBe("unread");
  });

  it("goes by the balance alone when the plans didn't say Enterprise (core#2165)", () => {
    const here = credits({ setUp: "here", workspaceLimits: LIMITS });
    expect(stateOf({ expected: false, credits: here })).toBe("here");
    // Everyone else waits for nothing, and is remembered as on none only once LibraOS said so.
    expect(cloudOf({ expected: false, reading: true })).toEqual({ state: "none", account: null });
    expect(cloudOf({ expected: false, credits: credits() })).toEqual({
      state: "none",
      account: ACCOUNT,
    });
  });

  it("stays as it last was while LibraOS doesn't answer, and isn't guessed the first time", () => {
    expect(stateOf({})).toBe("unread");
    expect(cloudOf({ remembered: REMEMBERED })).toMatchObject({
      state: "here",
      limits: LIMITS,
      origin: REMEMBERED.origin,
    });
    expect(stateOf({ remembered: null })).toBe("none");
    expect(rememberedCompany({ other: null, [ACCOUNT]: REMEMBERED })).toBe(ACCOUNT);
    expect(rememberedCompany({ other: null })).toBeNull();
  });

  it("waits for a first answer under way, whatever was said before it (core#2165)", () => {
    expect(stateOf({ reading: true, remembered: null })).toBe("unread");
    // Asked again later, the last answer stands meanwhile.
    expect(stateOf({ credits: credits(), reading: true, remembered: null })).toBe("none");
    // A sign-in forgets it, also where that answer is still at hand.
    const signedIn = withoutNoCompany({ [ACCOUNT]: null, other: REMEMBERED });
    expect(signedIn).toEqual({ other: REMEMBERED });
    const remembered = signedIn[ACCOUNT];
    expect(stateOf({ credits: credits(), reading: true, remembered })).toBe("unread");
    expect(stateOf({ remembered })).toBe("unread");
  });
});

describe("what a new chat runs on", () => {
  const HERE: CompanyCloud = {
    state: "here",
    account: ACCOUNT,
    limits: LIMITS,
    origin: "https://gateway.example.com",
    problem: null,
  };
  const PENDING: CompanyCloud = { ...HERE, state: "pending" };
  const SIGN_IN: CompanyCloud = { ...HERE, state: "signIn", origin: null };
  const UNREAD: CompanyCloud = { state: "unread", account: ACCOUNT };
  const NONE: CompanyCloud = { state: "none", account: null };
  const COMPANY = { kind: "cloud", account: ACCOUNT, company: true } as const;
  const machine = { kind: "machine", environmentId: EnvironmentId.make("env-other") } as const;
  const target = (input: Partial<Parameters<typeof runOnTargetOf>[0]>) =>
    runOnTargetOf({
      target: undefined,
      choice: undefined,
      company: HERE,
      placed: false,
      ...input,
    });

  it("is Cloud on the company gateway, also while that is being set up or isn't known", () => {
    for (const company of [HERE, PENDING, SIGN_IN, UNREAD])
      expect(target({ company })).toEqual(COMPANY);
  });

  it("is what the person chose for that chat", () => {
    for (const company of [HERE, SIGN_IN])
      expect(target({ choice: { kind: "here" }, company })).toBeUndefined();
    expect(target({ choice: machine })).toEqual(machine);
    expect(target({ target: machine })).toEqual(machine);
  });

  it("is its own machine when it is on Cloud already, or in a worktree there", () => {
    expect(target({ placed: true })).toBeUndefined();
  });

  it("is where its files are when Cloud can't open them, unless the person picked Cloud (core#2183)", () => {
    const inFolder = (files: CloudFiles, chosen?: RunOnChoice, company: CompanyCloud = HERE) =>
      target({ choice: choiceFor(chosen, files), company });
    for (const company of [HERE, PENDING, UNREAD])
      for (const files of ["stay", "needsGit"] as const)
        expect(inFolder(files, undefined, company)).toBeUndefined();
    for (const files of ["go", "unread"] as const) expect(inFolder(files)).toEqual(COMPANY);
    expect(inFolder("stay", { kind: "cloud" })).toEqual(COMPANY);
    expect(inFolder("stay", machine)).toEqual(machine);
    expect(inFolder("go", { kind: "here" })).toBeUndefined();
    expect(inFolder("stay", { kind: "cloud" }, NONE)).toBeUndefined();
  });

  it("waits, for Cloud chosen before the gateway was known, to hear whose limits it gets (core#2165)", () => {
    const chosen = { kind: "cloud", account: "jo@example.com" } as const;
    for (const company of [UNREAD, PENDING])
      expect(target({ target: chosen, company })).toEqual(COMPANY);
    expect(target({ target: chosen, company: NONE })).toEqual(chosen);
  });

  it("stays here by default where the person's own choice stands, and asks once put on Cloud (core#2211)", () => {
    const company: CompanyCloud = { state: "none", account: ACCOUNT, ownChoice: true };
    const chosen = { kind: "cloud", account: "jo@example.com" } as const;
    expect(target({ company })).toBeUndefined();
    expect(target({ company, target: machine })).toEqual(machine);
    expect(target({ company, target: chosen })).toEqual(COMPANY);
    // They answered that this chat goes where they set it themselves.
    const own = { ...chosen, company: false };
    expect(target({ company, target: own })).toEqual(own);
    expect(target({ company: HERE, target: own })).toEqual(COMPANY);
  });

  it("is Cloud while LibraOS models are off here, unless the person chose this computer since (cloud#1043)", () => {
    const off = (files: CloudFiles, chosen?: RunOnChoice, company: CompanyCloud = HERE) =>
      target({ choice: choiceFor(chosen, files, true), company, modelsOff: true });
    const before = { kind: "here" } as const;
    const since = { kind: "here", modelsOff: true } as const;
    // Its Send then says what of the files can't go.
    for (const files of ["go", "copy", "stay", "needsGit"] as const) {
      expect(off(files)).toEqual(COMPANY);
      expect(off(files, before)).toEqual(COMPANY);
      expect(off(files, since)).toBeUndefined();
    }
    expect(off("go", machine)).toEqual(machine);
    // Their own gateway kept chats here; its Send asks them now.
    const ownChoice: CompanyCloud = { state: "none", account: ACCOUNT, ownChoice: true };
    expect(off("go", undefined, ownChoice)).toEqual(COMPANY);
    expect(off("go", since, ownChoice)).toBeUndefined();
    expect(off("go", undefined, NONE)).toBeUndefined();
    // On again, both choices of this computer count.
    for (const chosen of [before, since])
      expect(target({ choice: choiceFor(chosen, "go") })).toBeUndefined();
  });

  it("is as before for everyone not on a company gateway", () => {
    expect(target({ company: NONE })).toBeUndefined();
    expect(target({ company: NONE, target: machine })).toEqual(machine);
    expect(target({ company: NONE, choice: machine })).toBeUndefined();
  });
});

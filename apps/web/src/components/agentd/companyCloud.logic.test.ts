import type { LibraosCompanyGateway, LibraosGatewayCredits } from "@t3tools/contracts";
import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { runOnTargetOf } from "./cloudRun.logic";
import {
  type CompanyCloud,
  companyCloudOf,
  enterpriseAccount,
  rememberedCompany,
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
  const stateOf = (...args: Parameters<typeof companyCloudOf>) => companyCloudOf(...args).state;

  it("concerns only an Enterprise account", () => {
    const account = { email: "Jo@example.com", workspace: "Acme" };
    expect(enterpriseAccount({ account, enterprise: true })).toBe(ACCOUNT);
    expect(enterpriseAccount({ account, enterprise: false })).toBeNull();
    expect(enterpriseAccount({ account: null, enterprise: true })).toBeNull();
    expect(stateOf(null, credits({ setUp: "here", workspaceLimits: LIMITS }), undefined)).toBe(
      "none",
    );
  });

  it("follows LibraOS's answer, with its limits", () => {
    const read = (gateway?: Partial<LibraosCompanyGateway>) =>
      companyCloudOf(ACCOUNT, credits(gateway), undefined);
    expect(read({ setUp: "here", workspaceLimits: LIMITS })).toEqual({
      state: "here",
      account: ACCOUNT,
      limits: LIMITS,
      problem: null,
    });
    expect(read({ setUp: "pending", workspaceLimits: LIMITS }).state).toBe("pending");
    expect(read({ setUp: { problem: "Busy." }, workspaceLimits: LIMITS })).toMatchObject({
      state: "pending",
      problem: "Busy.",
    });
    // The person's own gateway key, a company that gets no keys, and no company gateway at all.
    expect(read({}).state).toBe("none");
    expect(read().state).toBe("none");
  });

  it("stays as it last was while LibraOS doesn't answer, and isn't guessed the first time", () => {
    expect(stateOf(ACCOUNT, undefined, undefined)).toBe("unread");
    expect(stateOf(ACCOUNT, undefined, LIMITS)).toBe("here");
    expect(stateOf(ACCOUNT, undefined, null)).toBe("none");
    expect(rememberedCompany({ other: null, [ACCOUNT]: LIMITS })).toBe(ACCOUNT);
    expect(rememberedCompany({ other: null })).toBeNull();
  });
});

describe("what a new chat runs on", () => {
  const HERE: CompanyCloud = { state: "here", account: ACCOUNT, limits: LIMITS, problem: null };
  const PENDING: CompanyCloud = { ...HERE, state: "pending" };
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
    for (const company of [HERE, PENDING, UNREAD]) expect(target({ company })).toEqual(COMPANY);
  });

  it("is what the person chose for that chat", () => {
    expect(target({ choice: { kind: "here" } })).toBeUndefined();
    expect(target({ choice: machine })).toEqual(machine);
    expect(target({ target: machine })).toEqual(machine);
  });

  it("is its own machine when it is on Cloud already, or in a worktree there", () => {
    expect(target({ placed: true })).toBeUndefined();
  });

  it("keeps Cloud chosen before the gateway was known, on the company's once it is", () => {
    const chosen = { kind: "cloud", account: "jo@example.com" } as const;
    expect(target({ target: chosen, company: UNREAD })).toEqual(chosen);
    expect(target({ target: chosen, company: PENDING })).toEqual(COMPANY);
  });

  it("is as before for everyone not on a company gateway", () => {
    expect(target({ company: NONE })).toBeUndefined();
    expect(target({ company: NONE, target: machine })).toEqual(machine);
    expect(target({ company: NONE, choice: machine })).toBeUndefined();
  });
});

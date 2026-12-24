import {
  type AgentdWorkspaceDefaults,
  EnvironmentId,
  ProjectId,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  AgreementNeededError,
  type CloudAccount,
  CloudAccounts,
  type CloudRunDeps,
  type CloudRunStep,
  type CloudWorkspace,
  GitHubSignInNeededError,
  type OpenedWorkspace,
  type PlaceProjectDeps,
  ProjectElsewhereError,
  type WorkspacePlace,
  agreementNeeded,
  checkedOutFrom,
  cloudWorkspaceName,
  ensureRunOnTarget,
  githubRepositoryOf,
  isCompanyPlace,
  isUnsaid,
  lastUsedThere,
  offersCloud,
  pickCloudWorkspace,
  placeProject,
  sameTerms,
  standingOf,
  withLastUsed,
  workspacePlace,
} from "./cloudRun.logic";

const workspace = (name: string, state: CloudWorkspace["state"] = "running", localKey = true) => ({
  name,
  state,
  localKey,
});
const LIBRAOS: WorkspacePlace = { kind: "cloud" };
const GATEWAY: WorkspacePlace = { kind: "gateway", origin: "https://gateway.example.com" };
/** One opened on the person's own gateway; Engine names which only once another one is set. */
const onGateway = (
  name: string,
  state: CloudWorkspace["state"] = "running",
  origin: string | null = null,
): CloudWorkspace => ({ ...workspace(name, state), ownGateway: { origin } });
const MACHINE = EnvironmentId.make("env-cloud");
const THERE: ScopedProjectRef = { environmentId: MACHINE, projectId: ProjectId.make("there") };

/** A fake Engine and app, and the draft the steps must leave alone until `start`. */
function setup(
  listed: readonly CloudWorkspace[],
  fail?: keyof CloudRunDeps,
  opened: OpenedWorkspace["checkout"] = null,
  place: WorkspacePlace = LIBRAOS,
  /** When Engine says its agreement is missing; accepting it ends that. */
  agreement: "accepted" | "asked-first" | "asked-at-open" = "accepted",
) {
  const calls: string[] = [];
  const asked = Promise.withResolvers<void>();
  const accepted = Promise.withResolvers<void>();
  /** What GitHub refuses the project's step, one for each try. */
  const refusals: GitHubSignInNeededError[] = [];
  let missing = agreement !== "accepted";
  /** The only workspace that has the project's files, which can't get to another one. */
  const files = { onlyIn: null as string | null };
  const steps: CloudRunStep[] = [];
  const draft = { prompt: "fix the login bug", projectRef: null as ScopedProjectRef | null };
  const run =
    <T>(name: keyof CloudRunDeps, value: T) =>
    async (arg?: string) => {
      calls.push(arg === undefined ? name : `${name} ${arg}`);
      if (name === fail) throw new Error(`${name} failed`);
      return value;
    };
  const deps: CloudRunDeps = {
    readWorkspaces: () =>
      run("readWorkspaces", {
        workspaces: listed,
        place,
        agreementNeeded: agreement === "asked-first",
      })(),
    openWorkspace: async (name) => {
      const answer = await run("openWorkspace", { workspace: workspace(name), checkout: opened })(
        name,
      );
      if (missing) throw new AgreementNeededError({ message: "agreement" });
      return answer;
    },
    checkProject: (name) => {
      if (files.onlyIn !== null && files.onlyIn !== name)
        throw new ProjectElsewhereError({ message: "elsewhere" });
    },
    askAgreement: async () => {
      await run("askAgreement", null)();
      asked.resolve();
      await accepted.promise;
      missing = false;
    },
    askGitHub: (needed) => run("askGitHub", undefined)(needed.noAccess ? "again" : needed.repo),
    checkTerms: () => run("checkTerms", undefined)(),
    wakeWorkspace: (name) => run("wakeWorkspace", workspace(name))(name),
    connectMachine: async (name, onApprove) => {
      onApprove("BCDF-GHJK");
      return run("connectMachine", MACHINE)(name);
    },
    ensureProject: async (environmentId, cloud) => {
      const placed = await run(
        "ensureProject",
        THERE,
      )(
        cloud === null
          ? environmentId
          : `${environmentId} ${cloud.workspace}${cloud.checkedOut ? " checked-out" : ""}`,
      );
      const refused = refusals.shift();
      if (refused !== undefined) throw refused;
      return placed;
    },
    start: (projectRef, used) => {
      calls.push(`start ${used?.name ?? "-"}`);
      if (fail === "start") throw new Error("start failed");
      draft.projectRef = projectRef;
    },
  };
  return {
    calls,
    steps,
    draft,
    files,
    refusals,
    asked: asked.promise,
    accept: accepted.resolve,
    go: (target: Parameters<typeof ensureRunOnTarget>[0], lastUsed: string | null = null) =>
      ensureRunOnTarget(
        target,
        () => lastUsed,
        deps,
        (step) => steps.push(step),
      ),
  };
}

const CLOUD = { kind: "cloud", account: "me@example.com" } as const;

describe("where new workspaces open", () => {
  const read: Extract<AgentdWorkspaceDefaults, { state: "read" }> = {
    state: "read",
    provider: "gateway",
    credential: "key_file",
    gateway: "https://gateway.example.com",
    agreementAccepted: true,
    availableUsd: null,
    pricePerHour: null,
    limitPerDay: null,
    limitPerMonth: null,
    currency: "USD",
    canOpen: true,
    reason: null,
  };

  it("is the person's own gateway once one is set, else LibraOS Cloud, also while neither opens one", () => {
    expect(workspacePlace(read)).toEqual(GATEWAY);
    expect(workspacePlace({ ...read, gateway: "https://GATEWAY.example.com:443/v1" })).toEqual(
      GATEWAY,
    );
    // The gateway refused its key.
    expect(workspacePlace({ ...read, credential: "none", canOpen: false })).toEqual(GATEWAY);
    const cloud = { ...read, provider: "cloud", credential: "account" } as const;
    expect(workspacePlace(cloud)).toEqual(LIBRAOS);
    expect(workspacePlace({ ...cloud, credential: "none", gateway: null })).toEqual(LIBRAOS);
  });

  it("is not guessed when LibraOS Engine doesn't say, or names nothing to open one with", () => {
    expect(workspacePlace({ state: "unsupported" })).toBeNull();
    expect(workspacePlace({ ...read, credential: "none", gateway: null })).toBeNull();
    const { provider: _absent, ...older } = read;
    expect(workspacePlace({ ...older, credential: "none" })).toBeNull();
    expect(workspacePlace(older)).toEqual(GATEWAY);
  });
});

describe("the terms of a Send (core#2165)", () => {
  const terms = { account: "me", place: GATEWAY, limits: { perDay: 50, perMonth: 400 } };

  it("are another account's, another place's or another amount's once any of them changed", () => {
    expect(sameTerms(terms, { ...terms, place: { ...GATEWAY }, limits: { ...terms.limits } })).toBe(
      true,
    );
    const other: WorkspacePlace = { kind: "gateway", origin: "https://other.example.com" };
    for (const changed of [
      { account: "them" },
      { place: LIBRAOS },
      { place: other },
      { limits: { perDay: 50, perMonth: 300 } },
      { limits: { perDay: 40, perMonth: 400 } },
    ])
      expect(sameTerms(terms, { ...terms, ...changed })).toBe(false);
  });

  it("are the company's only on its own gateway, and not on one nobody names", () => {
    expect(isCompanyPlace(GATEWAY, "https://gateway.example.com")).toBe(true);
    expect(isCompanyPlace(GATEWAY, "https://other.example.com")).toBe(false);
    expect(isCompanyPlace(LIBRAOS, "https://gateway.example.com")).toBe(false);
    expect(isCompanyPlace({ kind: "gateway", origin: null }, null)).toBe(false);
    expect(isCompanyPlace(LIBRAOS, null)).toBe(false);
  });
});

describe("LibraOS Engine's agreement", () => {
  type ReadDefaults = Extract<AgentdWorkspaceDefaults, { state: "read" }>;
  const defaults = (agreementAccepted: boolean, reason: ReadDefaults["reason"]): ReadDefaults => ({
    state: "read",
    provider: "cloud",
    credential: "account",
    gateway: null,
    agreementAccepted,
    availableUsd: null,
    pricePerHour: null,
    limitPerDay: null,
    limitPerMonth: null,
    currency: "USD",
    canOpen: reason === null,
    reason,
  });

  it("is needed only when it is what stops an open: none accepted yet, or an older version", () => {
    // Engine answers the same for both: the version it carries isn't accepted here.
    expect(agreementNeeded(defaults(false, "eula_not_accepted"))).toBe(true);
    expect(agreementNeeded(defaults(true, null))).toBe(false);
    expect(agreementNeeded(defaults(true, "budget_exceeded"))).toBe(false);
    // An Engine that opens without an acceptance still says none is recorded.
    expect(agreementNeeded(defaults(false, null))).toBe(false);
    expect(agreementNeeded({ state: "unsupported" })).toBe(false);
  });

  it("leaves Cloud on offer only when nothing else stops an open", () => {
    const needed = defaults(false, "eula_not_accepted");
    expect(offersCloud(needed)).toBe(true);
    expect(offersCloud({ ...needed, availableUsd: 5 })).toBe(true);
    // Engine gives the agreement as its one reason though these stop it too.
    expect(offersCloud({ ...needed, credential: "none" })).toBe(false);
    expect(offersCloud({ ...needed, availableUsd: 0 })).toBe(false);
    expect(offersCloud(defaults(true, null))).toBe(true);
    expect(offersCloud(defaults(true, "budget_exceeded"))).toBe(false);
    expect(offersCloud({ state: "unsupported" })).toBe(false);
  });

  it("is asked for before anything is opened, and accepting goes on once", async () => {
    const run = setup([], undefined, null, GATEWAY, "asked-first");
    const going = run.go(CLOUD);
    await run.asked;
    expect(run.calls).toEqual(["readWorkspaces", "askAgreement"]);
    expect(run.steps).toEqual(["workspace", "agreement"]);
    expect(run.draft.projectRef).toBeNull();
    run.accept();
    run.accept();
    await going;
    expect(run.calls).toEqual([
      "readWorkspaces",
      "askAgreement",
      "checkTerms",
      "openWorkspace cloud",
      "connectMachine cloud",
      `ensureProject ${MACHINE} cloud`,
      "start cloud",
    ]);
  });

  it("is asked for too when Engine names it only as it opens, then the open is tried again", async () => {
    const run = setup([], undefined, null, LIBRAOS, "asked-at-open");
    const going = run.go(CLOUD);
    await run.asked;
    expect(run.calls).toEqual(["readWorkspaces", "openWorkspace cloud", "askAgreement"]);
    run.accept();
    await going;
    expect(run.steps.slice(0, 5)).toEqual(["workspace", "open", "agreement", "workspace", "open"]);
    expect(run.calls.filter((call) => call === "start cloud")).toHaveLength(1);
  });

  it("opens nothing when the Send's terms changed while it was open (core#2165)", async () => {
    const run = setup([], "checkTerms", null, GATEWAY, "asked-first");
    const going = run.go(CLOUD);
    await run.asked;
    run.accept();
    await expect(going).rejects.toThrow("checkTerms failed");
    expect(run.calls).toEqual(["readWorkspaces", "askAgreement", "checkTerms"]);
    expect(run.draft.projectRef).toBeNull();
  });

  it("isn't asked for by a workspace that is there already, nor by another machine", async () => {
    const there = setup([workspace("dev", "saved")], undefined, null, LIBRAOS, "asked-first");
    await there.go(CLOUD);
    expect(there.calls).not.toContain("askAgreement");
    const machine = setup([], undefined, null, LIBRAOS, "asked-first");
    await machine.go({ kind: "machine", environmentId: MACHINE });
    expect(machine.calls).not.toContain("askAgreement");
  });
});

describe("a repository the workspace can't read yet", () => {
  const needed = (noAccess: boolean) =>
    new GitHubSignInNeededError({
      message: "Engine's words",
      workspace: "dev",
      repo: "alice/widget",
      noAccess,
    });

  it("waits for GitHub sign-ins until one can read it, then starts once", async () => {
    const run = setup([workspace("dev")]);
    run.refusals.push(needed(false), needed(true));
    await run.go(CLOUD);
    expect(run.calls.filter((call) => /askGitHub|checkTerms|start/.test(call))).toEqual([
      "askGitHub alice/widget",
      "checkTerms",
      "askGitHub again",
      "checkTerms",
      "start dev",
    ]);
  });

  it("goes nowhere when the Send's terms changed during the wait", async () => {
    const run = setup([workspace("dev")], "checkTerms");
    run.refusals.push(needed(false));
    await expect(run.go(CLOUD)).rejects.toThrow("checkTerms failed");
    expect(run.draft.projectRef).toBeNull();
  });
});

describe("pickCloudWorkspace", () => {
  const pick = (
    workspaces: readonly CloudWorkspace[],
    lastUsed: string | null = null,
    place: WorkspacePlace = LIBRAOS,
  ) => pickCloudWorkspace({ workspaces, place }, lastUsed)?.name ?? null;

  it("takes the last used, else the only one, else one named cloud", () => {
    const many = [workspace("a"), workspace("b"), workspace("cloud")];
    expect(pick(many, "b")).toBe("b");
    expect(pick(many, "gone")).toBe("cloud");
    expect(pick([workspace("a")])).toBe("a");
    expect(pick([workspace("a"), workspace("b")])).toBeNull();
    // One opened from another computer can't be woken or connected from here.
    expect(pick([workspace("a", "running", false)], "a")).toBeNull();
  });

  it("takes one on the own gateway in the same order, never one on LibraOS Cloud (core#2145)", () => {
    expect(pick([workspace("cloud")], "cloud", GATEWAY)).toBeNull();
    expect(pick([workspace("cloud"), onGateway("dev")], "cloud", GATEWAY)).toBe("dev");
    const two = [workspace("cloud"), onGateway("a"), onGateway("b")];
    expect(pick(two, "b", GATEWAY)).toBe("b");
    expect(pick(two, null, GATEWAY)).toBeNull();
    // The one an earlier Send opened beside the LibraOS Cloud one's name.
    expect(pick([...two, onGateway("cloud-2")], null, GATEWAY)).toBe("cloud-2");
  });

  it("takes none on another gateway than the one set now", () => {
    const named = (origin: string) => [onGateway("dev", "running", origin)];
    expect(pick(named("https://gateway.example.com/v1"), null, GATEWAY)).toBe("dev");
    expect(pick(named("https://other.example.com"), "dev", GATEWAY)).toBeNull();
  });

  it("takes none the key LibraOS Engine holds now can't manage, and keeps its name free of the new one (core#2181)", () => {
    const first = { email: "first@example.com", workspace: null };
    const missing = (name: string, signedIn: boolean): CloudWorkspace => ({
      ...onGateway(name, "unreachable"),
      unmanaged: "missing",
      connectedWith: { ...first, signedIn },
    });
    const place = GATEWAY;
    const opens = (workspaces: readonly CloudWorkspace[]) =>
      cloudWorkspaceName({ workspaces, place });
    const second = [missing("cloud", false)];
    expect(pick(second, "cloud", place)).toBeNull();
    expect(opens(second)).toBe("cloud-2");
    // Once theirs is open it is found, also by a Retry; the first person's is after they are back.
    expect(pick([...second, onGateway("cloud-2")], null, place)).toBe("cloud-2");
    expect(pick([onGateway("cloud"), missing("cloud-2", false)], "cloud", place)).toBe("cloud");
    // The gateway's word counts for the same account too: another person's key was set by hand.
    expect(pick([missing("cloud", true)], "cloud", place)).toBeNull();
    expect(pick([{ ...workspace("cloud"), unmanaged: "missing" }], "cloud")).toBeNull();
    // One Engine can manage is theirs whoever connected it, as with a gateway key set by hand.
    const connectedWith = { ...first, signedIn: false };
    expect(pick([{ ...onGateway("cloud"), connectedWith }], null, place)).toBe("cloud");
  });

  it("in an outage takes the account's own, and neither takes nor replaces one another account connected (core#2181)", () => {
    const place = GATEWAY;
    const own = onGateway("cloud", "unreachable");
    const other: CloudWorkspace = {
      ...own,
      connectedWith: { email: "first@example.com", workspace: null, signedIn: false },
    };
    expect(pick([own], "cloud", place)).toBe("cloud");
    expect(isUnsaid({ workspaces: [own], place })).toBe(false);
    expect(pick([other], "cloud", place)).toBeNull();
    expect(isUnsaid({ workspaces: [other], place })).toBe(true);
    // Their own beside it is used all the same.
    expect(isUnsaid({ workspaces: [other, onGateway("cloud-2")], place })).toBe(false);
  });

  it("goes by LibraOS Engine's answer for one connected before the app kept accounts (core#2181)", () => {
    const place = GATEWAY;
    const older: CloudWorkspace = { ...onGateway("cloud"), environmentId: "environment-cloud" };
    // As with a gateway key set by hand, which Engine can still manage it with.
    expect(standingOf(older)).toBe("ours");
    expect(pick([older], "cloud", place)).toBe("cloud");
    // Signed out, or on another account: Engine holds no key for it.
    const noKey: CloudWorkspace = { ...older, unmanaged: "no_key" };
    expect(standingOf(noKey)).toBe("others");
    expect(pick([noKey, onGateway("cloud-2")], "cloud", place)).toBe("cloud-2");
    // The gateway didn't answer, and nothing else says whose it is.
    const outage: CloudWorkspace = { ...older, state: "unreachable" };
    expect(standingOf(outage)).toBe("unsaid");
    expect(isUnsaid({ workspaces: [outage], place })).toBe(true);
  });

  it("one it can't check on another service keeps nothing from opening here (core#2188)", () => {
    const connectedWith = { email: "first@example.com", workspace: null, signedIn: false };
    const onLibraos = { ...workspace("cloud", "unreachable"), connectedWith };
    const there = { workspaces: [onLibraos], place: GATEWAY };
    expect(isUnsaid(there)).toBe(false);
    expect(cloudWorkspaceName(there)).toBe("cloud-2");
    expect(isUnsaid({ workspaces: [onLibraos], place: LIBRAOS })).toBe(true);
    const elsewhere = {
      ...onGateway("cloud", "unreachable", "https://other.example.com"),
      connectedWith,
    };
    expect(isUnsaid({ workspaces: [elsewhere], place: GATEWAY })).toBe(false);
    expect(isUnsaid({ workspaces: [elsewhere], place: LIBRAOS })).toBe(false);
  });

  it("the account's own isn't used, nor replaced, before LibraOS Engine has its key again (core#2188)", () => {
    const place = GATEWAY;
    const connectedWith = { email: "first@example.com", workspace: "Acme", signedIn: true };
    const own = { ...onGateway("cloud", "running"), connectedWith };
    expect(standingOf(own)).toBe("ours");
    const noKey: CloudWorkspace = { ...own, unmanaged: "no_key" };
    expect(standingOf(noKey)).toBe("unready");
    expect(pick([noKey], "cloud", place)).toBeNull();
    expect(isUnsaid({ workspaces: [noKey], place })).toBe(true);
  });

  it("without an own gateway takes none on a gateway", () => {
    expect(pick([onGateway("cloud")], "cloud")).toBeNull();
    expect(pick([onGateway("dev"), workspace("a")], "dev")).toBe("a");
  });
});

const decodeAccounts = Schema.decodeSync(CloudAccounts);

describe("the workspace an account last used", () => {
  const workspaces = [workspace("mine"), onGateway("theirs")];
  const limits = { perDay: 2, perMonth: 20 };
  const last = (account: CloudAccount, place: WorkspacePlace) =>
    lastUsedThere(account, { workspaces, place });

  it("is kept for LibraOS Cloud and for each gateway, so switching back returns to it", () => {
    const cloud = withLastUsed(limits, "mine", LIBRAOS);
    expect(cloud).toEqual({ ...limits, workspace: "mine" });
    const both = withLastUsed(cloud, "theirs", GATEWAY);
    expect(last(both, GATEWAY)).toBe("theirs");
    expect(last(both, LIBRAOS)).toBe("mine");
    expect(last(cloud, GATEWAY)).toBeNull();
  });

  it("reads what an earlier build stored, only where that workspace is", () => {
    const stored = { "me@example.com": { ...limits, workspace: "theirs" } };
    const account = decodeAccounts(stored)["me@example.com"]!;
    expect(account).toEqual({ ...limits, workspace: "theirs" });
    expect(last(account, GATEWAY)).toBe("theirs");
    expect(last(account, LIBRAOS)).toBeNull();
  });
});

describe("ensureRunOnTarget", () => {
  it("uses the only workspace, connects it and starts on the project there", async () => {
    const run = setup([workspace("dev")]);
    await run.go(CLOUD);
    expect(run.calls).toEqual([
      "readWorkspaces",
      `connectMachine dev`,
      `ensureProject ${MACHINE} dev`,
      "start dev",
    ]);
    expect(run.steps).toEqual(["workspace", "connect", "approve", "project"]);
    expect(run.draft.projectRef).toEqual(THERE);
  });

  it("opens one named cloud when none fits, and wakes a saved one", async () => {
    const none = setup([workspace("a"), workspace("b")]);
    await none.go(CLOUD);
    expect(none.calls.slice(0, 3)).toEqual([
      "readWorkspaces",
      "openWorkspace cloud",
      "connectMachine cloud",
    ]);

    const saved = setup([workspace("a", "saved"), workspace("b")]);
    await saved.go(CLOUD, "a");
    expect(saved.calls.slice(0, 3)).toEqual([
      "readWorkspaces",
      "wakeWorkspace a",
      "connectMachine a",
    ]);
    expect(saved.steps).toContain("wake");
  });

  it.each([
    ["an older one named cloud", null],
    ["the one last used", "cloud"],
  ])(
    "with an own gateway set opens one there, leaving LibraOS Cloud's as it is: %s",
    async (_, lastUsed) => {
      const run = setup([workspace("cloud", "saved")], undefined, null, GATEWAY);
      await run.go(CLOUD, lastUsed);
      expect(run.calls).toEqual([
        "readWorkspaces",
        "openWorkspace cloud-2",
        "connectMachine cloud-2",
        `ensureProject ${MACHINE} cloud-2`,
        "start cloud-2",
      ]);
    },
  );

  it("wakes the own gateway's saved one beside LibraOS Cloud's", async () => {
    const run = setup([workspace("cloud"), onGateway("dev", "saved")], undefined, null, GATEWAY);
    await run.go(CLOUD, "cloud");
    expect(run.calls.slice(0, 3)).toEqual([
      "readWorkspaces",
      "wakeWorkspace dev",
      "connectMachine dev",
    ]);
  });

  it("opens under a free name while a gateway's workspace, or another computer's, has it", async () => {
    const listed = [onGateway("cloud"), workspace("cloud-2", "running", false)];
    const run = setup(listed);
    await run.go(CLOUD, "cloud");
    expect(run.calls.slice(0, 3)).toEqual([
      "readWorkspaces",
      "openWorkspace cloud-3",
      "connectMachine cloud-3",
    ]);
  });

  it("tells the project step when the open already checked the repository out", async () => {
    const run = setup([], undefined, { error: null });
    await run.go(CLOUD);
    expect(run.calls).toContain(`ensureProject ${MACHINE} cloud checked-out`);
  });

  it("stops at the project step on the open's failed checkout", async () => {
    const run = setup([], undefined, { error: "gh: Not Found (HTTP 404)" });
    await expect(run.go(CLOUD)).rejects.toThrow("gh: Not Found (HTTP 404)");
    expect(run.steps.at(-1)).toBe("project");
    expect(run.calls.some((call) => call.startsWith("ensureProject"))).toBe(false);
    expect(run.draft.projectRef).toBeNull();
  });

  it.each([
    ["one still to be opened", []],
    ["another, saved one", [workspace("dev", "saved")]],
  ] as const)(
    "opens and wakes nothing for a project whose files can't get to %s (core#2191)",
    async (_which, listed) => {
      const run = setup(listed);
      run.files.onlyIn = "first";
      await expect(run.go(CLOUD)).rejects.toBeInstanceOf(ProjectElsewhereError);
      expect(run.calls).toEqual(["readWorkspaces"]);
      expect(run.draft.projectRef).toBeNull();
    },
  );

  it("adds the project to a connected machine without touching workspaces", async () => {
    const run = setup([]);
    await run.go({ kind: "machine", environmentId: MACHINE });
    expect(run.calls).toEqual([`ensureProject ${MACHINE}`, "start -"]);
  });

  it.each([
    ["readWorkspaces", [workspace("dev")], "workspace"],
    ["openWorkspace", [], "open"],
    ["wakeWorkspace", [workspace("dev", "saved")], "wake"],
    ["connectMachine", [workspace("dev")], "approve"],
    ["ensureProject", [workspace("dev")], "project"],
    ["start", [workspace("dev")], "project"],
  ] as const)("a failed %s leaves the draft as typed", async (fail, listed, lastStep) => {
    const run = setup(listed, fail);
    await expect(run.go(CLOUD)).rejects.toThrow(`${fail} failed`);
    expect(run.steps.at(-1)).toBe(lastStep);
    expect(run.draft).toEqual({ prompt: "fix the login bug", projectRef: null });
  });
});

describe("githubRepositoryOf", () => {
  it("names a github.com remote as OWNER/REPO, and nothing else", () => {
    expect(githubRepositoryOf("git@github.com:Acme/Widgets.git")).toBe("acme/widgets");
    expect(githubRepositoryOf("https://github.com/acme/widgets")).toBe("acme/widgets");
    expect(githubRepositoryOf("https://gitlab.com/acme/widgets.git")).toBeNull();
    expect(githubRepositoryOf("https://github.com/acme/widgets/extra")).toBeNull();
  });
});

describe("the project on this computer a workspace's copy was checked out from (core#2191)", () => {
  const HERE = EnvironmentId.make("env-here");
  const project = (
    repo: string,
    title = "widget",
    environmentId = HERE,
  ): Pick<
    EnvironmentProject,
    "environmentId" | "title" | "workspaceRoot" | "repositoryIdentity"
  > => ({
    environmentId,
    title,
    workspaceRoot: `/home/me/code/${title}`,
    repositoryIdentity: {
      canonicalKey: `github.com/${repo}`,
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: `https://github.com/${repo}.git`,
      },
    },
  });
  const ALICE = project("alice/widget");
  const copy = { title: "widget", workspaceRoot: "/home/dev/src/widget" };

  it("has its repository's name as the folder and its title", () => {
    expect(checkedOutFrom(copy, [project("alice/gadget", "gadget"), ALICE], HERE)).toBe(ALICE);
  });

  it.each([
    ["another title", { ...copy, title: "home" }, [ALICE]],
    ["another folder", { ...copy, workspaceRoot: "/home/dev/widget" }, [ALICE]],
    ["a project of another machine", copy, [project("alice/widget", "widget", MACHINE)]],
    ["a project with no remote", copy, [{ ...ALICE, repositoryIdentity: null }]],
    ["projects of two repositories", copy, [ALICE, project("bob/widget")]],
  ])("isn't guessed from %s", (_what, from, projects) => {
    expect(checkedOutFrom(from, projects, HERE)).toBeNull();
  });
});

describe("placeProject", () => {
  const CHECKOUT = "/home/me/src/widgets";

  function project(fail?: "checkOut") {
    const calls: string[] = [];
    const deps: PlaceProjectDeps = {
      checkOut: async (name, repo) => {
        calls.push(`checkOut ${name} ${repo}`);
        if (fail === "checkOut") throw new Error("gh: authentication required");
      },
      register: async (repo) => {
        calls.push(`register ${repo}`);
        return { ref: THERE, cwd: CHECKOUT };
      },
      clone: async () => {
        calls.push("clone");
        return { ref: THERE, cwd: "/home/me/widgets" };
      },
      switchBranch: async (cwd, branch) => {
        calls.push(`switchBranch ${cwd} ${branch}`);
      },
    };
    return { calls, deps };
  }

  it("checks a GitHub repository out in the Cloud workspace, then switches branch", async () => {
    const run = project();
    const ref = await placeProject(
      { workspace: "cloud", checkedOut: false },
      "acme/widgets",
      "fix/login",
      run.deps,
    );
    expect(ref).toEqual(THERE);
    expect(run.calls).toEqual([
      "checkOut cloud acme/widgets",
      "register acme/widgets",
      `switchBranch ${CHECKOUT} fix/login`,
    ]);
  });

  it("stops on a failed checkout and never clones instead", async () => {
    const run = project("checkOut");
    await expect(
      placeProject({ workspace: "cloud", checkedOut: false }, "acme/widgets", "main", run.deps),
    ).rejects.toThrow("gh: authentication required");
    expect(run.calls).toEqual(["checkOut cloud acme/widgets"]);
  });

  it("skips the checkout the open already did", async () => {
    const run = project();
    await placeProject({ workspace: "cloud", checkedOut: true }, "acme/widgets", null, run.deps);
    expect(run.calls).toEqual(["register acme/widgets"]);
  });

  it("clones on any other machine, or a remote that isn't GitHub", async () => {
    const machine = project();
    await placeProject(null, "acme/widgets", "fix/login", machine.deps);
    expect(machine.calls).toEqual(["clone", "switchBranch /home/me/widgets fix/login"]);

    const elsewhere = project();
    await placeProject({ workspace: "cloud", checkedOut: false }, null, null, elsewhere.deps);
    expect(elsewhere.calls).toEqual(["clone"]);
  });
});

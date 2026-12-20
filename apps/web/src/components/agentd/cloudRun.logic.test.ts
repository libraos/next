import { EnvironmentId, ProjectId, type ScopedProjectRef } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  type CloudRunDeps,
  type CloudRunStep,
  type CloudWorkspace,
  type OpenedWorkspace,
  type PlaceProjectDeps,
  ensureRunOnTarget,
  githubRepositoryOf,
  pickCloudWorkspace,
  placeProject,
} from "./cloudRun.logic";

const workspace = (name: string, state: CloudWorkspace["state"] = "running", localKey = true) => ({
  name,
  state,
  localKey,
});
const MACHINE = EnvironmentId.make("env-cloud");
const THERE: ScopedProjectRef = { environmentId: MACHINE, projectId: ProjectId.make("there") };

/** A fake Engine and app, and the draft the steps must leave alone until `start`. */
function setup(
  listed: readonly CloudWorkspace[],
  fail?: keyof CloudRunDeps,
  opened: OpenedWorkspace["checkout"] = null,
) {
  const calls: string[] = [];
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
    listWorkspaces: () => run("listWorkspaces", listed)(),
    openWorkspace: (name) =>
      run("openWorkspace", { workspace: workspace(name), checkout: opened })(name),
    wakeWorkspace: (name) => run("wakeWorkspace", workspace(name))(name),
    connectMachine: async (name, onApprove) => {
      onApprove("BCDF-GHJK");
      return run("connectMachine", MACHINE)(name);
    },
    ensureProject: (environmentId, cloud) =>
      run(
        "ensureProject",
        THERE,
      )(
        cloud === null
          ? environmentId
          : `${environmentId} ${cloud.workspace}${cloud.checkedOut ? " checked-out" : ""}`,
      ),
    start: (projectRef, used) => {
      calls.push(`start ${used ?? "-"}`);
      if (fail === "start") throw new Error("start failed");
      draft.projectRef = projectRef;
    },
  };
  return {
    calls,
    steps,
    draft,
    go: (target: Parameters<typeof ensureRunOnTarget>[0], lastUsed: string | null = null) =>
      ensureRunOnTarget(target, lastUsed, deps, (step) => steps.push(step)),
  };
}

const CLOUD = { kind: "cloud", account: "me@example.com" } as const;

describe("pickCloudWorkspace", () => {
  it("takes the last used, else the only one, else one named cloud", () => {
    const many = [workspace("a"), workspace("b"), workspace("cloud")];
    expect(pickCloudWorkspace(many, "b")?.name).toBe("b");
    expect(pickCloudWorkspace(many, "gone")?.name).toBe("cloud");
    expect(pickCloudWorkspace([workspace("a")], null)?.name).toBe("a");
    expect(pickCloudWorkspace([workspace("a"), workspace("b")], null)).toBeNull();
    // One opened from another computer can't be woken or connected from here.
    expect(pickCloudWorkspace([workspace("a", "running", false)], "a")).toBeNull();
  });
});

describe("ensureRunOnTarget", () => {
  it("uses the only workspace, connects it and starts on the project there", async () => {
    const run = setup([workspace("dev")]);
    await run.go(CLOUD);
    expect(run.calls).toEqual([
      "listWorkspaces",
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
      "listWorkspaces",
      "openWorkspace cloud",
      "connectMachine cloud",
    ]);

    const saved = setup([workspace("a", "saved"), workspace("b")]);
    await saved.go(CLOUD, "a");
    expect(saved.calls.slice(0, 3)).toEqual([
      "listWorkspaces",
      "wakeWorkspace a",
      "connectMachine a",
    ]);
    expect(saved.steps).toContain("wake");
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

  it("adds the project to a connected machine without touching workspaces", async () => {
    const run = setup([]);
    await run.go({ kind: "machine", environmentId: MACHINE });
    expect(run.calls).toEqual([`ensureProject ${MACHINE}`, "start -"]);
  });

  it.each([
    ["listWorkspaces", [workspace("dev")], "workspace"],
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

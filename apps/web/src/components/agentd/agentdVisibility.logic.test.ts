import type { AgentdTaskRow } from "@t3tools/contracts/agentd";
import { describe, expect, it } from "vite-plus/test";

import {
  connectFixFor,
  agentdIndicatorState,
  machineFailingCheck,
  offerAccountLink,
  OFFER_AFTER_MS,
  onlyToolsNotSetUp,
  parseDefaultBudget,
  parseMaxWorkers,
  projectHasRunningWorker,
  remainingWorkOffer,
  showFirstTaskCard,
  suggestedMaxWorkers,
  workerOffer,
  workerOfferSignal,
  workerReadiness,
} from "./agentdVisibility.logic";

describe("agentdIndicatorState", () => {
  it.each([
    [null, null, "unknown"],
    [null, "AgentdNotFoundError", "not-installed"],
    [null, "AgentdCommandError", "attention"],
    [{ setUp: false, ok: true }, null, "not-set-up"],
    [{ setUp: true, ok: false }, null, "attention"],
    [{ setUp: true, ok: true }, null, "on"],
    // A later read that fails keeps agentd's last answer.
    [{ setUp: true, ok: true }, "AgentdCommandError", "on"],
  ] as const)("%j with %s reads %s", (status, failure, expected) => {
    expect(agentdIndicatorState(status, failure)).toBe(expected);
  });
});

describe("workerReadiness", () => {
  const pass = (id: string) => ({ id, status: "pass", detail: null, fix: null });
  const loggedOut = {
    id: "claude-login",
    status: "fail",
    detail: "not logged in, and neither is codex",
    fix: "claude auth login",
  };
  const status = {
    checks: [pass("binary"), pass("claude-login"), pass("codex-login")],
    defaultWorker: "claude",
    missingSkills: [],
  } as const;
  const base = { engine: "on", status, isRepo: true } as const;

  it("is ready only when the engine, the worker's sign-in and the repository all hold", () => {
    expect(workerReadiness(base)).toEqual({ kind: "ready", missingSkills: [] });
    expect(workerReadiness({ ...base, isRepo: false })).toEqual({
      kind: "setup-required",
      missing: "repository",
    });
    expect(
      workerReadiness({ ...base, status: { ...status, checks: [pass("binary"), loggedOut] } }),
    ).toEqual({ kind: "setup-required", missing: "sign-in", worker: "claude", check: loggedOut });
  });

  it.each([
    ["not-installed", { kind: "setup-required", missing: "engine", engine: "not-installed" }],
    ["not-set-up", { kind: "setup-required", missing: "engine", engine: "not-set-up" }],
    ["unknown", { kind: "unknown" }],
  ] as const)("names an engine that is %s", (engine, expected) => {
    expect(workerReadiness({ ...base, engine, status: null })).toEqual(expected);
  });

  it("leaves another worker's failing setup check to that worker", () => {
    const piMcp = { id: "pi-mcp", status: "fail", detail: "not registered", fix: "connect pi" };
    const codexMcp = { id: "codex-mcp", status: "fail", detail: "missing", fix: "connect codex" };
    const checks = [...status.checks, piMcp, codexMcp];
    expect(
      workerReadiness({ ...base, engine: "attention", status: { ...status, checks } }),
    ).toEqual({ kind: "ready", missingSkills: [] });
    expect(
      workerReadiness({
        ...base,
        engine: "attention",
        worker: "codex",
        status: { ...status, checks },
      }),
    ).toEqual({ kind: "setup-failed", missing: "engine", check: codexMcp });
    const claudeHooks = { id: "claude-hooks", status: "fail", detail: "missing", fix: "connect" };
    expect(
      workerReadiness({
        ...base,
        engine: "attention",
        status: { ...status, checks: [...status.checks, claudeHooks] },
      }),
    ).toEqual({ kind: "setup-failed", missing: "engine", check: claudeHooks });
  });

  it("fails on a failing required check with agentd's fix, or when agentd does not answer", () => {
    const server = { id: "server", status: "fail", detail: "device revoked", fix: "join again" };
    expect(
      workerReadiness({ ...base, engine: "attention", status: { ...status, checks: [server] } }),
    ).toEqual({ kind: "setup-failed", missing: "engine", check: server });
    expect(workerReadiness({ ...base, engine: "attention", status: null })).toEqual({
      kind: "setup-failed",
      missing: "engine",
    });
  });

  it("checks the chosen worker's sign-in, and none for Cloud Workers", () => {
    const codexOut = {
      id: "codex-login",
      status: "optional",
      detail: "not logged in",
      fix: "codex login",
    };
    const mixed = { ...status, checks: [pass("claude-login"), codexOut] };
    expect(workerReadiness({ ...base, status: mixed })).toMatchObject({ kind: "ready" });
    expect(workerReadiness({ ...base, status: mixed, worker: "codex" })).toMatchObject({
      missing: "sign-in",
      worker: "codex",
    });
    expect(
      workerReadiness({ ...base, status: mixed, worker: "codex", placement: "cloud" }),
    ).toMatchObject({ kind: "ready" });
    expect(
      workerReadiness({ ...base, status: mixed, worker: "codex", placement: "workspace" }),
    ).toMatchObject({ kind: "ready" });
    expect(workerReadiness({ ...base, status: { ...status, defaultWorker: null } })).toMatchObject({
      missing: "sign-in",
      worker: null,
    });
    const piMissing = { id: "pi", status: "optional", detail: "not found", fix: null };
    const withPi = { ...mixed, checks: [...mixed.checks, piMissing] };
    expect(workerReadiness({ ...base, status: withPi, worker: "pi" })).toMatchObject({
      missing: "sign-in",
      worker: "pi",
      check: piMissing,
    });
    expect(workerReadiness({ ...base, status: withPi, worker: "claude" })).toMatchObject({
      kind: "ready",
    });
    expect(
      workerReadiness({
        ...base,
        status: { ...withPi, checks: [...mixed.checks, pass("pi")] },
        worker: "pi",
      }),
    ).toMatchObject({ kind: "ready" });
  });

  it("warns about missing Skills without blocking, for the default worker only", () => {
    const skills = { ...status, missingSkills: ["agentd-setup"] };
    expect(workerReadiness({ ...base, status: skills })).toEqual({
      kind: "ready",
      missingSkills: ["agentd-setup"],
    });
    const opencode = { ...skills, checks: [...skills.checks, pass("opencode-worker")] };
    expect(workerReadiness({ ...base, status: opencode, worker: "opencode" })).toEqual({
      kind: "ready",
      missingSkills: [],
    });
  });

  it("starts managed Pi workers independently of interactive Pi MCP registration", () => {
    const piMcp = {
      id: "pi-mcp",
      status: "fail",
      detail: "not registered",
      fix: "libraos-engine connect pi",
    };
    const checks = [...status.checks, pass("pi"), piMcp];
    const withPi = { ...base, engine: "attention" as const, status: { ...status, checks } };
    expect(workerReadiness({ ...withPi, worker: "pi" })).toEqual({
      kind: "ready",
      missingSkills: [],
    });
    // Interactive Pi registration is Pi's own and never blocks a Claude worker either.
    expect(workerReadiness(withPi)).toEqual({ kind: "ready", missingSkills: [] });
    const config = { id: "config", status: "fail", detail: "invalid config", fix: null };
    expect(
      workerReadiness({
        ...withPi,
        worker: "pi",
        status: { ...status, checks: [...checks, config] },
      }),
    ).toEqual({
      kind: "setup-failed",
      missing: "engine",
      check: config,
    });
  });

  it("lets no check of this machine's worker tools stop a task in a workspace or Cloud Workers", () => {
    const fail = (id: string) => ({ id, status: "fail", detail: "broken", fix: null });
    const local = ["claude-mcp", "claude-approval", "claude", "worker-limit", "git"];
    for (const id of local) {
      const broken = { ...base, engine: "attention" as const };
      const checks = { ...status, checks: [...status.checks, fail(id)] };
      expect(workerReadiness({ ...broken, status: checks })).toMatchObject({
        kind: "setup-failed",
        check: { id },
      });
      for (const placement of ["workspace", "cloud"] as const)
        expect(workerReadiness({ ...broken, status: checks, placement })).toEqual({
          kind: "ready",
          missingSkills: [],
        });
    }
    // The Engine that places the task is still this machine's: its own config holds everywhere.
    const config = fail("config");
    for (const placement of ["workspace", "cloud", "local"] as const)
      expect(
        workerReadiness({
          ...base,
          engine: "attention",
          status: { ...status, checks: [...status.checks, config] },
          placement,
        }),
      ).toEqual({ kind: "setup-failed", missing: "engine", check: config });
  });

  describe("with no Git identity (core#2170)", () => {
    // Engine's own texts for its `git` check (checkGit, internal/agentd/doctor.go).
    const git = (detail: string) => ({ id: "git", status: "fail", detail, fix: "git config" });
    const noIdentity = git("git has no user.name or user.email; a worker's commit would fail");
    const noGit = git("git not found; workers commit their work with it");
    const fail = (id: string) => ({ id, status: "fail", detail: "broken", fix: null });
    const read = (
      onCloud: boolean,
      ...failing: ReadonlyArray<ReturnType<typeof git | typeof fail>>
    ) =>
      workerReadiness({
        ...base,
        engine: "attention",
        status: { ...status, checks: [...status.checks, ...failing] },
        onCloud,
      });

    it.each([
      noIdentity,
      git("git has no user.name; a worker's commit would fail"),
      git("git has no user.email; a worker's commit would fail"),
    ])("asks a Cloud workspace only for the name and email: $detail", (check) => {
      expect(read(true, check)).toEqual({ kind: "setup-required", missing: "git-identity" });
    });

    it("keeps Setup failed on this computer and other machines", () => {
      expect(read(false, noIdentity)).toMatchObject({ kind: "setup-failed", check: noIdentity });
    });

    it.each([
      ["git itself is missing", [noGit], noGit],
      ["another check fails", [fail("config")], fail("config")],
      ["another check fails too", [noIdentity, fail("config")], noIdentity],
      // One this worker doesn't need still counts: the identity is then not all that is wrong.
      ["another worker's check fails too", [noIdentity, fail("codex-mcp")], noIdentity],
      ["no model is signed in either", [noIdentity, fail("codex-login")], noIdentity],
    ] as const)("keeps Setup failed on a Cloud workspace when %s", (_when, failing, check) => {
      expect(read(true, ...failing)).toMatchObject({ kind: "setup-failed", check });
    });
  });

  it("warns about missing Skills only for a worker on this machine", () => {
    const skills = { ...status, missingSkills: ["agentd-setup"] };
    expect(workerReadiness({ ...base, status: skills, placement: "workspace" })).toEqual({
      kind: "ready",
      missingSkills: [],
    });
  });

  it("runs a workspace task in the workspace's checkout, whatever this folder is", () => {
    for (const isRepo of [false, null] as const)
      expect(workerReadiness({ ...base, isRepo, placement: "workspace" })).toEqual({
        kind: "ready",
        missingSkills: [],
      });
    expect(workerReadiness({ ...base, isRepo: false, placement: "cloud" })).toMatchObject({
      missing: "repository",
    });
  });

  it("waits for the project's git status, and judges the machine alone with no project", () => {
    expect(workerReadiness({ ...base, isRepo: null })).toEqual({ kind: "unknown" });
    expect(workerReadiness({ ...base, isRepo: undefined })).toMatchObject({ kind: "ready" });
  });
});

describe("connectFixFor", () => {
  it("names the tool whose connect fixes the check", () => {
    expect(connectFixFor("claude-hooks")).toBe("claude");
    expect(connectFixFor("claude-mcp")).toBe("claude");
    expect(connectFixFor("claude-approval")).toBe("claude");
    expect(connectFixFor("codex-mcp")).toBe("codex");
    expect(connectFixFor("codex-approval")).toBe("codex");
    expect(connectFixFor("opencode-mcp")).toBe("opencode");
    expect(connectFixFor("pi-mcp")).toBe("pi");
  });

  it("names none for a check connect does not fix", () => {
    expect(connectFixFor("config")).toBeNull();
    expect(connectFixFor("claude-login")).toBeNull();
    expect(connectFixFor("toString")).toBeNull();
  });
});

describe("machineFailingCheck", () => {
  const fail = (id: string) => ({ id, status: "fail", detail: null, fix: null });
  const piMcp = fail("pi-mcp");

  it("names a check the default worker needs before one only another worker needs", () => {
    const hooks = fail("claude-hooks");
    const login = fail("claude-login");
    const of = (checks: ReadonlyArray<ReturnType<typeof fail>>) =>
      machineFailingCheck({ checks, defaultWorker: "claude" });
    expect(of([piMcp, hooks])).toEqual({ check: hooks, needed: true });
    expect(of([piMcp, login])).toEqual({ check: login, needed: true });
    expect(of([piMcp, fail("codex-login")])).toEqual({ check: piMcp, needed: false });
    expect(of([])).toBeNull();
  });

  it("leaves interactive Pi's registration out of what a Pi worker needs", () => {
    expect(machineFailingCheck({ checks: [piMcp], defaultWorker: "pi" })).toEqual({
      check: piMcp,
      needed: false,
    });
  });
});

describe("onlyToolsNotSetUp (core#2202)", () => {
  // Engine's own texts for these checks (checkClient and checkGit, internal/agentd/doctor.go).
  const fail = (id: string, detail: string | null) => ({ id, status: "fail", detail, fix: "curl" });
  const claude = fail("claude", "not found, and neither is codex; agentd needs at least one");
  const codex = fail("codex", "not found, and neither is claude; agentd needs at least one");
  const git = fail("git", "git not found; workers commit their work with it");
  const noName = fail("git", "git has no user.name or user.email; a commit fails");
  const never = "handoffs offered with --worker never start";
  const noAgent = fail("watchdog", `no LaunchAgent /Users/me/watchdog.plist; ${never}`);
  const noTask = fail("watchdog", `no task watchdog (this root's watchdog); ${never}`);
  const others = [
    { id: "binary", status: "pass", detail: null, fix: null },
    { id: "claude-login", status: "optional", detail: "claude is not installed", fix: null },
  ];

  it.each([
    ["no coding tool", [claude, codex]],
    ["no Git", [git]],
    ["neither", [claude, codex, git]],
    ["a Git with no name, as a Mac's stub reads", [claude, codex, noName]],
    ["no service on a Mac", [claude, codex, noName, noAgent]],
    ["no service on Windows", [claude, codex, git, noTask]],
  ])("holds with %s", (_what, failing) => {
    expect(onlyToolsNotSetUp([...others, ...failing])).toBe(true);
  });

  it.each([
    ["nothing fails", []],
    ["a tool is there but doesn't run", [fail("claude", "/bin/claude --version failed: exit 1")]],
    ["the other tool is there but broken", [claude, fail("codex", "/bin/codex is outside PATH")]],
    ["the service was set up and stopped", [fail("watchdog", `watchdog is not loaded; ${never}`)]],
    ["Git doesn't run", [claude, codex, fail("git", "/usr/bin/git --version failed: exit 1")]],
    ["a tool's check says nothing", [fail("claude", null)]],
    ["another check fails too", [claude, codex, fail("config", "invalid config")]],
    ["another check has the same words", [fail("ledger", "not found")]],
    ["a registration is broken too", [git, fail("claude-mcp", "agentd is not registered")]],
  ])("does not hold when %s", (_when, failing) => {
    expect(onlyToolsNotSetUp([...others, ...failing])).toBe(false);
  });
});

describe("workerOfferSignal", () => {
  const base = { running: true, startedAtMs: 0, nowMs: 0, sentWhileRunning: false };
  it("fires after five minutes of one turn or a message sent while it runs", () => {
    expect(workerOfferSignal({ ...base, nowMs: OFFER_AFTER_MS - 1 })).toBe(false);
    expect(workerOfferSignal({ ...base, nowMs: OFFER_AFTER_MS })).toBe(true);
    expect(workerOfferSignal({ ...base, sentWhileRunning: true })).toBe(true);
    expect(workerOfferSignal({ ...base, startedAtMs: null, nowMs: OFFER_AFTER_MS })).toBe(false);
    expect(workerOfferSignal({ ...base, running: false, sentWhileRunning: true })).toBe(false);
  });
});

describe("workerOffer", () => {
  const base = {
    suggestWorkers: true,
    dismissedInThread: false,
    signal: true,
    codeThread: true,
    agentdSetUp: true,
    branch: null,
    workerRunning: false,
    cloudLinked: false,
  } as const;
  it("offers a local worker on a feature branch", () => {
    expect(workerOffer(base)).toBe("local");
  });
  it.each([
    ["offers are off", { suggestWorkers: false }],
    ["Not now in this thread", { dismissedInThread: true }],
    ["no signal", { signal: false }],
    ["a Chat thread", { codeThread: false }],
    ["agentd not set up", { agentdSetUp: false }],
    ["a folder that is not a git repository", { branch: "not-repo" }],
    ["git status unknown", { branch: undefined }],
    ["a worker already running", { workerRunning: true }],
    ["a detached head without a linked account", { branch: "detached" }],
  ] as const)("hides with %s", (_reason, change) => {
    expect(workerOffer({ ...base, ...change })).toBeNull();
  });
  it("names Cloud Workers on a detached head when the account is linked", () => {
    expect(workerOffer({ ...base, branch: "detached", cloudLinked: true })).toBe("cloud");
  });
  it("offers a local worker on main, and Cloud Workers too when the account is linked", () => {
    expect(workerOffer({ ...base, branch: "protected" })).toBe("local");
    expect(workerOffer({ ...base, branch: "protected", cloudLinked: true })).toBe("local-or-cloud");
  });
});

describe("projectHasRunningWorker", () => {
  const row = (fields: Partial<AgentdTaskRow>) =>
    ({ workerRunning: false, runsOn: "local", state: "offered", ...fields }) as AgentdTaskRow;
  it("counts running local workers and claimed team or cloud tasks of this project", () => {
    const mine = () => true;
    expect(projectHasRunningWorker([row({ workerRunning: true })], mine)).toBe(true);
    expect(projectHasRunningWorker([row({ runsOn: "cloud", state: "claimed" })], mine)).toBe(true);
    expect(projectHasRunningWorker([row({ state: "claimed" })], mine)).toBe(false);
    expect(projectHasRunningWorker([row({ workerRunning: true })], () => false)).toBe(false);
  });
});

describe("showFirstTaskCard", () => {
  const shows = {
    neverShowAgain: false,
    hiddenThisSession: false,
    codeThread: true,
    agentdOn: true,
    isRepo: true,
  } as const;

  it.each([
    [{}, true],
    [{ hiddenThisSession: true }, false],
    [{ neverShowAgain: true }, false],
    [{ agentdOn: false }, false],
    [{ codeThread: false }, false],
    [{ isRepo: undefined }, false],
    [{ isRepo: false }, false],
  ] as const)("%j shows the card: %s", (change, expected) => {
    expect(showFirstTaskCard({ ...shows, ...change })).toBe(expected);
  });
});

describe("parseDefaultBudget", () => {
  it("reads minutes and dollars", () => {
    expect(parseDefaultBudget("60m,$5")).toEqual({ minutes: 60, dollars: 5 });
    expect(parseDefaultBudget("15m,$2.50")).toEqual({ minutes: 15, dollars: 2.5 });
    expect(parseDefaultBudget("$5")).toBeNull();
  });
});

describe("offerAccountLink", () => {
  it.each([
    [null, null],
    [undefined, null],
    [{ supported: true, problem: "setup" }, true],
    // Linked: an account key is installed, whatever else agentd reports.
    [{ supported: true, problem: null }, false],
    [{ supported: true, problem: "credit" }, false],
    [{ supported: true, problem: "balance" }, false],
    // This agentd has no Cloud Workers, so there is nothing to link.
    [{ supported: false, problem: "setup" }, false],
    // Engine didn't answer: undecided, so onboarding stays open with a Retry.
    [{ supported: true, unreachable: true, problem: null }, null],
    [{ supported: true, unreachable: true, problem: "setup" }, null],
  ] as const)("%j offers the link step: %s", (account, expected) => {
    expect(offerAccountLink(account)).toBe(expected);
  });
});

describe("suggestedMaxWorkers", () => {
  const gb = (n: number) => n * 1024 ** 3;
  it.each([
    [
      "a Mac with 8 performance cores and 64 GB",
      { cpuCount: 10, performanceCores: 8, memoryBytes: gb(64) },
      4,
    ],
    [
      "a Mac Studio with 16 performance cores and 128 GB",
      { cpuCount: 20, performanceCores: 16, memoryBytes: gb(128) },
      8,
    ],
    ["an 8 GB laptop", { cpuCount: 8, memoryBytes: gb(7.6) }, 4],
    ["Linux with 32 cores and 128 GB", { cpuCount: 32, memoryBytes: gb(125.7) }, 7],
    ["192 cores and 2 TB", { cpuCount: 192, memoryBytes: gb(2015) }, 64],
    ["30 cores on a server that does not report memory", { cpuCount: 30 }, 10],
  ] as const)("%s suggests %i workers", (_name, hardware, expected) => {
    expect(suggestedMaxWorkers(hardware)).toBe(expected);
  });
});

describe("parseMaxWorkers", () => {
  it.each([
    ["3", 3],
    [" 12 ", 12],
    ["64", 64],
    ["0", null],
    ["65", null],
    ["2.5", null],
    ["-1", null],
    ["", null],
  ] as const)("%j reads as %s", (text, expected) => {
    expect(parseMaxWorkers(text)).toBe(expected);
  });
});

describe("remainingWorkOffer", () => {
  const offers = {
    finalMessage: "Fixed the parser.\n\nStatus: remaining: update the docs",
    latestTurn: true,
    turnRunning: false,
    awaitingUser: false,
    suggestWorkers: true,
    agentdSetUp: true,
    canStartTask: true,
    hasWorkingDirectory: true,
    dismissed: false,
    cloudLinked: false,
  };

  it("offers the remaining work, with cloud only where Cloud Workers is linked", () => {
    expect(remainingWorkOffer(offers)).toEqual({ remaining: "update the docs", cloud: false });
    expect(remainingWorkOffer({ ...offers, cloudLinked: true })).toEqual({
      remaining: "update the docs",
      cloud: true,
    });
  });

  it.each([
    [{ finalMessage: "All set.\nStatus: done" }],
    [{ finalMessage: "Status: blocked: which branch?" }],
    [{ finalMessage: "There is work remaining." }],
    [{ finalMessage: "Status: remaining: docs\nThen I stopped." }],
    [{ latestTurn: false }],
    [{ turnRunning: true }],
    [{ awaitingUser: true }],
    [{ dismissed: true }],
    [{ suggestWorkers: false }],
    [{ agentdSetUp: false }],
    [{ canStartTask: false }],
    [{ hasWorkingDirectory: false }],
  ])("%j makes no offer", (change) => {
    expect(remainingWorkOffer({ ...offers, ...change })).toBeNull();
  });
});

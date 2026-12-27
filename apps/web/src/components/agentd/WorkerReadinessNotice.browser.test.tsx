import type { AgentdDoctorCheck, AgentdWorkerTool } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";

// A fake LibraOS Engine: its doctor checks, `connect`, and the status read the app re-runs after it.
const engine = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const engine = {
    allowed: true,
    status: { checks: [] as AgentdDoctorCheck[], updatedAt: 0 },
    connect: vi.fn(),
    // The status read connect's onSettled starts, answering after connect returned: the latest
    // time a Date holds, later than any return.
    recheck(checks: AgentdDoctorCheck[]) {
      engine.status = { checks, updatedAt: 8.64e15 };
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return engine;
});

vi.mock("~/lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const { useSyncExternalStore } = await import("react");
  return {
    agentdEnvironment: {
      connectAgent: { permissionAtom: () => Atom.make(engine.allowed) },
    },
    useAgentdCommands: () => ({ connectAgent: engine.connect }),
    useAgentdStatus: () => {
      const status = useSyncExternalStore(engine.subscribe, () => engine.status);
      return {
        data: { setUp: true, ok: false, checks: status.checks, defaultWorker: "claude" },
        dataUpdatedAt: status.updatedAt,
        error: null,
        failure: null,
        isPending: false,
      };
    },
  };
});

import { useAgentdStatus } from "~/lib/agentdState";
import { workerReadiness } from "./agentdVisibility.logic";
import { WorkerReadinessNotice } from "./WorkerReadiness";

const environmentId = "env-1" as EnvironmentId;
const HOOKS_FIX = "jq '.hooks.PostToolUse += [...]' ~/.claude/settings.json";
const pass = (id: string): AgentdDoctorCheck => ({ id, status: "pass", detail: null, fix: null });
const hooksFailing: AgentdDoctorCheck = {
  id: "claude-hooks",
  status: "fail",
  detail: "agentd hook is missing from PostToolUse in ~/.claude/settings.json",
  fix: HOOKS_FIX,
};

function Panel({ worker }: { readonly worker?: AgentdWorkerTool }) {
  const status = useAgentdStatus(environmentId).data;
  const readiness = workerReadiness({
    engine: "attention",
    status,
    worker: worker ?? null,
    isRepo: true,
  });
  return (
    <WorkerReadinessNotice environmentId={environmentId} readiness={readiness} enginePage={false} />
  );
}

function setup(checks: AgentdDoctorCheck[], allowed = true) {
  engine.allowed = allowed;
  engine.status = { checks, updatedAt: 1 };
  let finish: (ok: boolean) => void = () => {};
  engine.connect.mockReset().mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = (ok) =>
          resolve(
            ok
              ? AsyncResult.success({ output: "connected claude" })
              : AsyncResult.failure(
                  Cause.fail(new Error("claude: settings.json is not valid JSON")),
                ),
          );
      }),
  );
  return { finish: (ok = true) => finish(ok) };
}

it("offers Fix for a check connect fixes, with the hand command under Fix by hand", async () => {
  setup([hooksFailing]);
  await using _screen = await render(<Panel />);
  await expect.element(page.getByText(/claude-hooks is failing/)).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Fix", exact: true })).toBeVisible();
  await expect
    .element(page.getByText("Adds LibraOS Engine to Claude Code’s settings."))
    .toBeVisible();
  await expect.element(page.getByText(HOOKS_FIX)).not.toBeVisible();
  await page.getByText("Fix by hand").click();
  await expect.element(page.getByText(HOOKS_FIX)).toBeVisible();
});

it("runs the bundled engine's connect for the check's client, then shows Fixed once the re-check passes", async () => {
  const { finish } = setup([hooksFailing]);
  await using _screen = await render(<Panel />);
  await page.getByRole("button", { name: "Fix", exact: true }).click();
  expect(engine.connect).toHaveBeenCalledWith({
    environmentId,
    input: { agent: "claude", dryRun: false },
  });
  await expect.element(page.getByRole("button", { name: "Fixing…" })).toBeDisabled();
  finish();
  // connect returned; the setup check has not answered yet.
  await expect.element(page.getByRole("button", { name: "Fixing…" })).toBeDisabled();
  engine.recheck([pass("claude-hooks")]);
  await expect
    .element(page.getByText("Fixed: LibraOS Engine check claude-hooks passes now."))
    .toBeVisible();
  await expect.element(page.getByText(/is failing/)).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: /Fix/ })).not.toBeInTheDocument();
});

it("shows the remaining failure and its command when the check still fails", async () => {
  const { finish } = setup([hooksFailing]);
  await using _screen = await render(<Panel />);
  await page.getByRole("button", { name: "Fix", exact: true }).click();
  finish();
  engine.recheck([{ ...hooksFailing, detail: "agentd hook is missing from Stop" }]);
  await expect
    .element(page.getByText("Fix ran, but LibraOS Engine check claude-hooks still fails."))
    .toBeVisible();
  await expect.element(page.getByText(/missing from Stop/)).toBeVisible();
  await expect.element(page.getByText(HOOKS_FIX)).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Fix", exact: true })).toBeEnabled();
});

it("shows why connect failed and the remaining failure", async () => {
  const { finish } = setup([hooksFailing]);
  await using _screen = await render(<Panel />);
  await page.getByRole("button", { name: "Fix", exact: true }).click();
  finish(false);
  engine.recheck([hooksFailing]);
  await expect
    .element(page.getByText("Fix did not finish: claude: settings.json is not valid JSON"))
    .toBeVisible();
  await expect.element(page.getByText(HOOKS_FIX)).toBeVisible();
});

it("runs connect codex for a codex check and connect opencode for opencode's", async () => {
  setup([{ id: "codex-approval", status: "fail", detail: "approval off", fix: "x" }]);
  {
    await using _screen = await render(<Panel worker="codex" />);
    await expect.element(page.getByText("Adds LibraOS Engine to Codex’s settings.")).toBeVisible();
    await page.getByRole("button", { name: "Fix", exact: true }).click();
    expect(engine.connect).toHaveBeenLastCalledWith({
      environmentId,
      input: { agent: "codex", dryRun: false },
    });
  }
  setup([{ id: "opencode-mcp", status: "fail", detail: "not registered", fix: "y" }]);
  await using _screen = await render(<Panel worker="opencode" />);
  await page.getByRole("button", { name: "Fix", exact: true }).click();
  expect(engine.connect).toHaveBeenLastCalledWith({
    environmentId,
    input: { agent: "opencode", dryRun: false },
  });
});

it("offers no Fix for another worker's check while Claude is the worker", async () => {
  setup([
    { id: "pi-mcp", status: "fail", detail: "not registered", fix: "libraos-engine connect pi" },
  ]);
  await using _screen = await render(<Panel />);
  await expect.element(page.getByText(/pi-mcp/)).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("button", { name: "Fix", exact: true }))
    .not.toBeInTheDocument();
});

it("keeps today's text and command, with no Fix, for a check connect does not fix", async () => {
  setup([{ id: "config", status: "fail", detail: "no config.toml", fix: "libraos-core init" }]);
  await using _screen = await render(<Panel />);
  await expect.element(page.getByText(/config is failing: no config.toml/)).toBeVisible();
  await expect.element(page.getByText("libraos-core init")).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Fix", exact: true }))
    .not.toBeInTheDocument();
  await expect.element(page.getByText("Fix by hand")).not.toBeInTheDocument();
});

it("offers no Fix where this connection may not change the environment", async () => {
  setup([hooksFailing], false);
  await using _screen = await render(<Panel />);
  await expect.element(page.getByText(HOOKS_FIX)).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Fix", exact: true }))
    .not.toBeInTheDocument();
});

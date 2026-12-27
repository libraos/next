import type { AgentdStatus } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { WELCOME_ROLE_KEY } from "../../onboarding/welcomeState";

vi.mock("../../lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    agentdEnvironment: { repairServices: { permissionAtom: () => allowed } },
    useAgentdCommands: () => ({ repairServices: vi.fn() }),
  };
});

import { AgentdStatusDetails } from "./AgentdPageReads";

const notSetUp: AgentdStatus = {
  version: "libraos-engine v0.1.29",
  ok: false,
  setUp: false,
  defaultWorker: null,
  teamServer: null,
  checks: [
    { id: "config", status: "fail", detail: "no config.toml", fix: "libraos-engine init" },
    { id: "claude-login", status: "fail", detail: "not logged in", fix: "claude auth login" },
  ],
};

function storedRole(role: string) {
  localStorage.setItem(WELCOME_ROLE_KEY, JSON.stringify(role));
  return { [Symbol.dispose]: () => localStorage.removeItem(WELCOME_ROLE_KEY) };
}

const details = () => (
  <AgentdStatusDetails
    status={notSetUp}
    environmentId={"env-1" as EnvironmentId}
    onRepaired={vi.fn()}
    onSetUp={vi.fn()}
  />
);

it("calls the Engine optional, with no failing checks or commands, for a field not offered it", async () => {
  using _role = storedRole("legal");
  await using _screen = await render(details());

  await expect.element(page.getByText("LibraOS Engine is optional")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Set up LibraOS Engine" })).toBeVisible();
  const shown = document.body.textContent;
  for (const warning of ["Checks failed", "is not set up", "claude auth login", "init"])
    expect(shown).not.toContain(warning);
});

it("keeps the not set up warning and failing checks for an engineer", async () => {
  using _role = storedRole("engineer");
  await using _screen = await render(details());

  await expect.element(page.getByText("LibraOS Engine is not set up")).toBeVisible();
  await expect.element(page.getByText("Checks failed")).toBeVisible();
  await expect.element(page.getByText("claude auth login")).toBeVisible();
});

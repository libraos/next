import { EnvironmentId, type AgentdWorkspaceSession } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render, stubGlobal } from "../../../test/render";

const LINK = "http://127.0.0.1:41234/login?code=0123456789abcdef0123456789abcdef";

const fake = vi.hoisted(() => ({
  primary: "env-here" as string,
  answers: [] as AgentdWorkspaceSession[],
  run: vi.fn(),
  // The desktop app's launcher of links in the system browser.
  openExternal: vi.fn<(url: string) => Promise<boolean>>(),
}));

vi.mock("~/lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  const denied = Atom.make(false);
  return {
    agentdEnvironment: {
      workspaceSession: { permissionAtom: () => allowed },
      workspaceCredential: { permissionAtom: () => denied },
    },
  };
});
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => fake.run }));
vi.mock("~/state/environments", () => ({ usePrimaryEnvironmentId: () => fake.primary }));
vi.mock("~/state/server", async () => {
  const { Atom } = await import("effect/reactivity");
  const config = Atom.make({ keybindings: [] });
  return { serverEnvironment: { configValueAtom: () => config } };
});
vi.mock("~/components/ThreadTerminalDrawer", () => ({
  TerminalViewport: (props: { threadId: string; terminalId: string }) => (
    <div>
      terminal {props.threadId}/{props.terminalId}
    </div>
  ),
}));

import { AgentdWorkspaceAccess } from "./AgentdWorkspaceAccess";

const here = EnvironmentId.make("env-here");

function setup(answers: AgentdWorkspaceSession[], primary = "env-here") {
  fake.primary = primary;
  fake.answers = answers;
  fake.openExternal.mockReset().mockResolvedValue(true);
  fake.run.mockReset().mockImplementation(async () => ({
    _tag: "Success",
    value: fake.answers.shift() ?? { kind: "closed" },
  }));
}

const ADDRESS = "127.0.0.1:41234";

it("starts the workspace's SSH terminal, and Close terminal ends it", async () => {
  setup([
    { kind: "terminal", threadId: "agentd-workspace-dev", terminalId: "ssh", cwd: "/home/ana" },
  ]);
  await using _screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await page.getByRole("button", { name: "Terminal", exact: true }).click();
  expect(fake.run).toHaveBeenLastCalledWith({
    environmentId: here,
    input: { name: "dev", kind: "terminal", open: true },
  });
  await expect.element(page.getByText("terminal agentd-workspace-dev/ssh")).toBeVisible();
  await page.getByRole("button", { name: "Close terminal" }).click();
  expect(fake.run).toHaveBeenLastCalledWith({
    environmentId: here,
    input: { name: "dev", kind: "terminal", open: false },
  });
  await expect.element(page.getByText("terminal agentd-workspace-dev/ssh")).not.toBeInTheDocument();
});

/** The desktop app, its link launcher the fake's. */
function desktop() {
  return stubGlobal("desktopBridge", {
    getClientPlatform: () => "darwin",
    openExternal: fake.openExternal,
  });
}

it("opens the one-time link the server gives this computer's desktop app, once", async () => {
  using _bridge = desktop();
  const open = vi.spyOn(window, "open");
  setup([{ kind: "dash", address: ADDRESS, signInUrl: LINK }]);
  await using _screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await page.getByRole("button", { name: "Open dash" }).click();
  await expect.element(page.getByText(/The dash opened in your browser/)).toBeVisible();
  expect(fake.openExternal).toHaveBeenCalledExactlyOnceWith(LINK);
  expect(open).not.toHaveBeenCalled();
  open.mockRestore();
  await page.getByRole("button", { name: "Close dash" }).click();
  expect(fake.run).toHaveBeenLastCalledWith({
    environmentId: here,
    input: { name: "dev", kind: "dash", open: false },
  });
});

it("shows Engine's message when the dash is refused", async () => {
  using _bridge = desktop();
  setup([{ kind: "error", error: { code: "failed", message: "No sign-in link." } }]);
  await using _screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await page.getByRole("button", { name: "Open dash" }).click();
  await expect.element(page.getByText("No sign-in link.")).toBeVisible();
  expect(fake.openExternal).not.toHaveBeenCalled();
  await expect.element(page.getByRole("button", { name: "Open dash" })).toBeVisible();
});

it("tells a web page where the dash runs, opening no tab, even on a loopback page", async () => {
  // A browser on an SSH forward also sees a loopback page; only the server knows it's local.
  expect(["localhost", "127.0.0.1"]).toContain(window.location.hostname);
  const open = vi.spyOn(window, "open");
  setup([{ kind: "dash", address: ADDRESS }]);
  await using _screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await page.getByRole("button", { name: "Open dash" }).click();
  await expect
    .element(page.getByText(/runs on the computer that runs this LibraOS Next server/))
    .toBeVisible();
  await expect.element(page.getByText(ADDRESS, { exact: true })).toBeVisible();
  await expect.element(page.getByText(/The dash opened in your browser/)).not.toBeInTheDocument();
  expect(open).not.toHaveBeenCalled();
  open.mockRestore();
  await page.getByRole("button", { name: "Close dash" }).click();
  expect(fake.run).toHaveBeenLastCalledWith({
    environmentId: here,
    input: { name: "dev", kind: "dash", open: false },
  });
});

it("never opens or shows another computer's dash link in the desktop app", async () => {
  using _bridge = desktop();
  // An older server sends its link to every client.
  setup([{ kind: "dash", signInUrl: LINK }], "env-elsewhere");
  await using screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await page.getByRole("button", { name: "Open dash" }).click();
  await expect
    .element(page.getByText(/runs on the computer that runs this LibraOS Next server/))
    .toBeVisible();
  await expect.element(page.getByText(ADDRESS, { exact: true })).toBeVisible();
  expect(screen.container.textContent).not.toContain("code=");
  expect(fake.openExternal).not.toHaveBeenCalled();
});

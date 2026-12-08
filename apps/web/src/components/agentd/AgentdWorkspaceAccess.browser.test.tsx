import { EnvironmentId, type AgentdWorkspaceSession } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";

const LINK = "http://127.0.0.1:41234/login?code=0123456789abcdef0123456789abcdef";

const fake = vi.hoisted(() => ({
  primary: "env-here" as string,
  answers: [] as AgentdWorkspaceSession[],
  run: vi.fn(),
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
  fake.run.mockReset().mockImplementation(async () => ({
    _tag: "Success",
    value: fake.answers.shift() ?? { kind: "closed" },
  }));
}

/** The tab a click opens on the web, restored to the real `window.open` when the test ends. */
function fakeTab() {
  const tab = { opener: {} as unknown, location: { replace: vi.fn() }, close: vi.fn() };
  const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
  return Object.assign(tab, { [Symbol.dispose]: () => open.mockRestore() });
}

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

it("opens the dash's one-time link once, in the tab opened during the click", async () => {
  using tab = fakeTab();
  setup([{ kind: "dash", signInUrl: LINK }]);
  await using _screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await page.getByRole("button", { name: "Open dash" }).click();
  await expect.element(page.getByRole("button", { name: "Close dash" })).toBeVisible();
  expect(window.open).toHaveBeenCalledWith("about:blank", "_blank");
  expect(tab.opener).toBeNull();
  expect(tab.location.replace).toHaveBeenCalledTimes(1);
  expect(tab.location.replace).toHaveBeenCalledWith(LINK);
  await page.getByRole("button", { name: "Close dash" }).click();
  expect(fake.run).toHaveBeenLastCalledWith({
    environmentId: here,
    input: { name: "dev", kind: "dash", open: false },
  });
});

it("closes the tab and shows Engine's message when the dash is refused", async () => {
  using tab = fakeTab();
  setup([{ kind: "error", error: { code: "failed", message: "No sign-in link." } }]);
  await using _screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await page.getByRole("button", { name: "Open dash" }).click();
  await expect.element(page.getByText("No sign-in link.")).toBeVisible();
  expect(tab.close).toHaveBeenCalled();
  expect(tab.location.replace).not.toHaveBeenCalled();
});

it("offers no Open dash for another computer's environment, whose loopback isn't this one", async () => {
  setup([], "env-elsewhere");
  await using _screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await expect.element(page.getByRole("button", { name: "Terminal", exact: true })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Open dash" })).not.toBeInTheDocument();
});

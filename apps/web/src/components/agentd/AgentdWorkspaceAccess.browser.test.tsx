import {
  EnvironmentId,
  type AgentdWorkspacePorts,
  type AgentdWorkspaceSession,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render, stubGlobal } from "../../../test/render";

const LINK = "http://127.0.0.1:41234/login?code=0123456789abcdef0123456789abcdef";

const fake = vi.hoisted(() => ({
  primary: "env-here" as string,
  answers: [] as Array<AgentdWorkspaceSession | AgentdWorkspacePorts>,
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
      workspacePorts: {},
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

function setup(
  answers: Array<AgentdWorkspaceSession | AgentdWorkspacePorts>,
  primary = "env-here",
) {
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
  await using _screen = await render(
    <AgentdWorkspaceAccess environmentId={here} name="dev" open />,
  );
  await expect.element(page.getByText(/task board, opened in your browser/)).toBeVisible();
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
  await using _screen = await render(
    <AgentdWorkspaceAccess environmentId={here} name="dev" open />,
  );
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
  await using _screen = await render(
    <AgentdWorkspaceAccess environmentId={here} name="dev" open />,
  );
  await expect
    .element(page.getByText(/task board, on the computer that runs this LibraOS Next server/))
    .toBeVisible();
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

it("keeps Close dash beside where the dash runs once the details are shut", async () => {
  setup([{ kind: "dash", address: ADDRESS }]);
  await using screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" open />);
  await page.getByRole("button", { name: "Open dash" }).click();
  await expect.element(page.getByText(ADDRESS, { exact: true })).toBeVisible();
  await screen.rerender(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await expect
    .element(page.getByRole("region", { name: "Details of dev" }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "Close dash" }).click();
  expect(fake.run).toHaveBeenLastCalledWith({
    environmentId: here,
    input: { name: "dev", kind: "dash", open: false },
  });
  await expect.element(page.getByText(ADDRESS, { exact: true })).not.toBeInTheDocument();
});

it("never opens or shows another computer's dash link in the desktop app", async () => {
  using _bridge = desktop();
  // An older server sends its link to every client.
  setup([{ kind: "dash", signInUrl: LINK }], "env-elsewhere");
  await using screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" open />);
  await page.getByRole("button", { name: "Open dash" }).click();
  await expect
    .element(page.getByText(/runs on the computer that runs this LibraOS Next server/))
    .toBeVisible();
  await expect.element(page.getByText(ADDRESS, { exact: true })).toBeVisible();
  expect(screen.container.textContent).not.toContain("code=");
  expect(fake.openExternal).not.toHaveBeenCalled();
});

/** `window.open`, so Open loads nothing, restored when the test ends. */
function stubOpen() {
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  return { [Symbol.dispose]: () => open.mockRestore() };
}

it("lists what listens in the workspace, forwards a port, opens it and stops", async () => {
  setup([
    {
      kind: "ports",
      ports: [
        { port: 3000, process: "vite", localAddress: null },
        { port: 8080, process: null, localAddress: null },
      ],
    },
    { kind: "forward", port: 3000, localAddress: "127.0.0.1:3001" },
    { kind: "stopped", port: 3000 },
  ]);
  using _open = stubOpen();
  await using _screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await page.getByRole("button", { name: "Ports", exact: true }).click();
  expect(fake.run).toHaveBeenLastCalledWith({
    environmentId: here,
    input: { name: "dev", action: "list" },
  });
  await expect.element(page.getByText("vite")).toBeVisible();
  await page.getByRole("button", { name: "Forward", exact: true }).first().click();
  expect(fake.run).toHaveBeenLastCalledWith({
    environmentId: here,
    input: { name: "dev", action: "forward", port: 3000 },
  });
  await expect.element(page.getByText("on 127.0.0.1:3001")).toBeVisible();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  expect(window.open).toHaveBeenCalledWith(
    "http://127.0.0.1:3001",
    "_blank",
    "noopener,noreferrer",
  );
  expect(window.open).toHaveBeenCalledTimes(1);
  await page.getByRole("button", { name: "Stop forwarding" }).click();
  expect(fake.run).toHaveBeenLastCalledWith({
    environmentId: here,
    input: { name: "dev", action: "stop", port: 3000 },
  });
  await expect.element(page.getByText("on 127.0.0.1:3001")).not.toBeInTheDocument();
  // Listing connects to the workspace, so it happens once per opened panel, not on a timer.
  expect(fake.run.mock.calls.filter(([{ input }]) => input.action === "list")).toHaveLength(1);
});

it("shows Engine's reason when a port can't be forwarded, and an empty workspace", async () => {
  setup([
    { kind: "ports", ports: [{ port: 3000, process: null, localAddress: null }] },
    {
      kind: "error",
      error: { code: "remote_not_listening", message: "Nothing listens on 3000 in dev." },
    },
    { kind: "ports", ports: [] },
  ]);
  await using _screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await page.getByRole("button", { name: "Ports", exact: true }).click();
  await page.getByRole("button", { name: "Forward", exact: true }).click();
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Nothing listens on 3000 in dev.");
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect.element(page.getByText("Nothing is listening in this workspace.")).toBeVisible();
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
});

it("offers no Ports where the forward would listen on another computer", async () => {
  setup([], "env-other");
  await using _screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await expect.element(page.getByRole("button", { name: "Terminal", exact: true })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Ports" })).not.toBeInTheDocument();
});

import type {
  AgentdWorkspaceMachine,
  AgentdWorkspacePorts,
  AgentdWorkspaceSession,
} from "@t3tools/contracts/agentd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { fakeTimers, render, stubGlobal } from "../../../test/render";

const LINK = "http://127.0.0.1:41234/login?code=0123456789abcdef0123456789abcdef";

const fake = vi.hoisted(() => ({
  primary: "env-here" as string,
  // The client's connection to each saved environment, by id; absent: not saved here.
  phases: new Map<string, string>(),
  /** The route each environment is saved under here, by its id; none said for the others. */
  routes: new Map<string, string>(),
  answers: [] as Array<AgentdWorkspaceSession | AgentdWorkspacePorts | AgentdWorkspaceMachine>,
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
      workspaceMachine: { permissionAtom: () => allowed },
    },
    useAgentdWorkspaces: () => ({ data: undefined }),
  };
});
// Signed out of LibraOS, so the routes cleanup asks Engine about no workspaces.
vi.mock(import("~/lib/libraosGatewayState"), async (original) => ({
  ...(await original()),
  useLibraosGateway: (() => ({ environmentId: null, data: undefined })) as never,
}));
// The routes cleanup also mounts the LibraOS key keeper and the Connect after a sign-in, whose cases
// are in ChatView.cloudGateway and ChatView.runOnCloud.
vi.mock("./cloudGateway", () => ({ CloudGatewayKeeper: () => null }));
vi.mock("./cloudWake", () => ({ CloudReconnectKeeper: () => null }));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => fake.run }));
vi.mock("~/connection/onboarding", () => ({ connectPairing: {} }));
vi.mock("~/connection/catalog", async () => {
  const { Atom } = await import("effect/reactivity");
  const catalogValueAtom = Atom.make({ entries: new Map() });
  return { environmentCatalog: { removeRoute: {}, catalogValueAtom } };
});
vi.mock("~/state/environments", () => ({
  usePrimaryEnvironmentId: () => fake.primary,
  useEnvironment: (id: string | null) => {
    const phase = id === null ? undefined : fake.phases.get(id);
    return phase === undefined ? null : { connection: { phase } };
  },
  readEnvironment: (id: string) =>
    fake.routes.has(id)
      ? { entry: { target: { _tag: "BearerConnectionTarget", connectionId: fake.routes.get(id) } } }
      : null,
}));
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

import { AgentdSavedWorkspaceMachine, AgentdWorkspaceAccess } from "./AgentdWorkspaceAccess";
import { AgentdWorkspaceRoutesCleanup } from "./AgentdWorkspaceRoutesCleanup";

const here = EnvironmentId.make("env-here");

function setup(
  answers: Array<AgentdWorkspaceSession | AgentdWorkspacePorts | AgentdWorkspaceMachine>,
  primary = "env-here",
) {
  fake.primary = primary;
  fake.answers = answers;
  fake.phases = new Map([["env-ws", "connected"]]);
  fake.openExternal.mockReset().mockResolvedValue(true);
  fake.run.mockReset().mockImplementation(async (call: unknown) => {
    // The machine button's read on mount, adding the environment it connects, removing it.
    if (typeof call === "object" && call !== null && "routeId" in call)
      return { _tag: "Success", value: undefined };
    const { input, pairingUrl } = call as { input?: { action?: string }; pairingUrl?: string };
    if (input?.action === "status")
      return { _tag: "Success", value: { kind: "status", name: "dev", environmentId: null } };
    if (pairingUrl !== undefined) return { _tag: "Success", value: "env-workspace" };
    return { _tag: "Success", value: fake.answers.shift() ?? { kind: "closed" } };
  });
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

/** The dash and terminal calls, without the machine button's status reads. */
const sessionCalls = () =>
  fake.run.mock.calls
    .map(([call]) => (call as { input?: { kind?: string; open?: boolean } }).input)
    .filter((input) => input?.kind !== undefined);

it("ends a dash or terminal that answers after its page closed, opening nothing", async () => {
  using _bridge = desktop();
  setup([]);
  const answers: Array<(value: AgentdWorkspaceSession) => void> = [];
  fake.run.mockImplementation(({ input }: { input: { open?: boolean; action?: string } }) =>
    input.action === "status"
      ? Promise.resolve({
          _tag: "Success",
          value: { kind: "status", name: "dev", environmentId: null },
        })
      : input.open
        ? new Promise((resolve) => answers.push((value) => resolve({ _tag: "Success", value })))
        : Promise.resolve({ _tag: "Success", value: { kind: "closed" } }),
  );
  await using screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" open />);
  await page.getByRole("button", { name: "Open dash" }).click();
  await page.getByRole("button", { name: "Terminal", exact: true }).click();
  expect(answers).toHaveLength(2);
  await screen.unmount();
  answers[0]?.({ kind: "dash", address: ADDRESS, signInUrl: LINK });
  answers[1]?.({ kind: "terminal", threadId: "agentd-workspace-dev", terminalId: "ssh", cwd: "/" });
  await expect.poll(() => sessionCalls().length).toBe(4);
  expect(sessionCalls().slice(2)).toEqual([
    { name: "dev", kind: "dash", open: false },
    { name: "dev", kind: "terminal", open: false },
  ]);
  expect(fake.openExternal).not.toHaveBeenCalled();
});

it("never lets a left page's late answer close the terminal a newer page opened", async () => {
  using _bridge = desktop();
  setup([]);
  const answers: Array<(value: AgentdWorkspaceSession) => void> = [];
  fake.run.mockImplementation(({ input }: { input: { open?: boolean; action?: string } }) =>
    input.action === "status"
      ? Promise.resolve({
          _tag: "Success",
          value: { kind: "status", name: "dev", environmentId: null },
        })
      : input.open
        ? new Promise((resolve) => answers.push((value) => resolve({ _tag: "Success", value })))
        : Promise.resolve({ _tag: "Success", value: { kind: "closed" } }),
  );
  const opened = {
    kind: "terminal",
    threadId: "agentd-workspace-dev",
    terminalId: "ssh",
    cwd: "/",
  };
  const left = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" open />);
  await page.getByRole("button", { name: "Terminal", exact: true }).click();
  await left.unmount();
  await using screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" open />);
  await page.getByRole("button", { name: "Terminal", exact: true }).click();
  expect(answers).toHaveLength(2);
  answers[0]?.(opened as AgentdWorkspaceSession);
  answers[1]?.(opened as AgentdWorkspaceSession);
  await expect.element(screen.getByRole("button", { name: "Close terminal" })).toBeVisible();
  expect(sessionCalls().map((input) => input?.open)).toEqual([true, true]);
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
  // A page, even on a loopback address, is never given the inside server's pairing code.
  await expect
    .element(page.getByRole("button", { name: "Connect as machine" }))
    .not.toBeInTheDocument();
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

const RELAY_HOST_ID = "0123456789abcdef0123456789abcdef";
const RELAY_PAIRING_URL = `https://${RELAY_HOST_ID}.relay.invalid/pair#token=PAIRCODE123&relay=https%3A%2F%2Fconsole.example`;
const REMOVED_ROUTE = {
  environmentId: "env-ws",
  routeId: `bearer:env-ws:https://${RELAY_HOST_ID}.relay.invalid`,
};

it("signs the workspace in, adds it through its relay, and disconnect removes it", async () => {
  using _bridge = desktop();
  setup([
    {
      kind: "signIn",
      name: "dev",
      userCode: "WXYZ-1234",
      verificationUriComplete: "https://console.example/device?code=WXYZ-1234",
      expiresAt: 0,
    },
    { kind: "connected", name: "dev", pairingUrl: RELAY_PAIRING_URL, environmentId: "env-ws" },
    { kind: "disconnected", name: "dev", environmentId: "env-ws", relayHostId: RELAY_HOST_ID },
  ]);
  let approve = () => {};
  const approved = new Promise<void>((resolve) => (approve = resolve));
  const run = fake.run.getMockImplementation()!;
  fake.run.mockImplementation(async (call: { input?: { action?: string } }) => {
    if (call.input?.action === "await") await approved;
    return run(call);
  });
  await using _screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await page.getByRole("button", { name: "Connect as machine" }).click();
  // The person approves the workspace's own sign-in in the browser this app opened.
  await expect.element(page.getByText("WXYZ-1234")).toBeVisible();
  expect(fake.openExternal).toHaveBeenCalledWith("https://console.example/device?code=WXYZ-1234");
  approve();
  await expect.element(page.getByRole("button", { name: "Disconnect" })).toBeVisible();
  expect(fake.run).toHaveBeenCalledWith({
    environmentId: here,
    input: { name: "dev", action: "await" },
  });
  // Through the relay alone: no loopback forward is added.
  // Only the environment the workspace named is added from the link.
  expect(fake.run).toHaveBeenLastCalledWith({
    pairingUrl: RELAY_PAIRING_URL,
    expectedEnvironmentId: "env-ws",
    knownAddressOnly: true,
  });
  await expect.element(page.getByText("WXYZ-1234")).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Disconnect" }).click();
  expect(fake.run).toHaveBeenCalledWith({
    environmentId: here,
    input: { name: "dev", action: "disconnect" },
  });
  expect(fake.run).toHaveBeenLastCalledWith(REMOVED_ROUTE);
  await expect.element(page.getByRole("button", { name: "Connect as machine" })).toBeVisible();
});

it("offers Disconnect for a saved workspace, shows Disconnecting until LibraOS confirms, then nothing", async () => {
  using _bridge = desktop();
  setup([
    { kind: "disconnecting", name: "dev", environmentId: "env-ws", relayHostId: RELAY_HOST_ID },
  ]);
  let status: Record<string, unknown> = { environmentId: "env-ws", relayHostId: RELAY_HOST_ID };
  const run = fake.run.getMockImplementation()!;
  fake.run.mockImplementation(async (call: { input?: { action?: string } }) =>
    call.input?.action === "status"
      ? { _tag: "Success", value: { kind: "status", name: "dev", ...status } }
      : run(call),
  );
  await using _screen = await render(
    <AgentdSavedWorkspaceMachine environmentId={here} name="dev" />,
  );
  await page.getByRole("button", { name: "Disconnect" }).click();
  expect(fake.run).toHaveBeenCalledWith({
    environmentId: here,
    input: { name: "dev", action: "disconnect" },
  });
  // Never "disconnected" early: the environment stays until LibraOS confirms.
  await expect.element(page.getByRole("button", { name: "Disconnecting…" })).toBeDisabled();
  expect(fake.run).not.toHaveBeenCalledWith(REMOVED_ROUTE);
  using _timers = fakeTimers();
  status = { environmentId: null };
  await vi.advanceTimersByTimeAsync(10_000);
  await expect.element(page.getByRole("button", { name: /Disconnect/ })).not.toBeInTheDocument();
  expect(fake.run).toHaveBeenCalledWith(REMOVED_ROUTE);
});

it("says which key to revoke in Console when Disconnect left the workspace's key working", async () => {
  using _bridge = desktop();
  const key = "LibraOS Next in workspace dev";
  setup([
    {
      kind: "disconnected",
      name: "dev",
      environmentId: "env-ws",
      relayHostId: RELAY_HOST_ID,
      gatewayKeyLeft: key,
    },
  ]);
  let status: Record<string, unknown> = { environmentId: "env-ws", relayHostId: RELAY_HOST_ID };
  withStatus(() => status);
  await using screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await page.getByRole("button", { name: "Disconnect" }).click();
  // The workspace is disconnected all the same; the key is named until it is revoked.
  await expect.element(page.getByRole("button", { name: "Connect as machine" })).toBeVisible();
  expect(fake.run).toHaveBeenCalledWith(REMOVED_ROUTE);
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent(
      `LibraOS didn’t revoke the key “${key}” that workspace dev was given, so it still works. Revoke it on the API keys page in LibraOS Console. Open API keys`,
    );
  await expect
    .element(page.getByRole("link", { name: "Open API keys" }))
    .toHaveAttribute("href", expect.stringMatching(/\/api-keys$/));

  // The row read again later, as after a restart of this app, still says so.
  status = { environmentId: null, gatewayKeyLeft: key };
  await screen.unmount();
  await using _again = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await expect.element(page.getByRole("link", { name: "Open API keys" })).toBeVisible();
});

it("removes a confirmed workspace's relay route the server kept while the app was closed", async () => {
  using _bridge = desktop();
  const route = { environmentId: "env-ws", relayHostId: RELAY_HOST_ID };
  const told = Promise.withResolvers<void>();
  fake.run.mockReset().mockImplementation(async (call: Record<string, unknown>) => {
    if ("routeId" in call) return { _tag: "Success", value: undefined };
    const input = call.input as { removed?: unknown };
    if (input.removed !== undefined) told.resolve();
    const routes = input.removed === undefined ? [route] : [];
    return { _tag: "Success", value: { kind: "routes", routes, pending: false } };
  });
  await using _screen = await render(<AgentdWorkspaceRoutesCleanup />);
  await told.promise;
  // Only the relay route by its host: the environment's other routes stay.
  expect(fake.run).toHaveBeenCalledWith(REMOVED_ROUTE);
  expect(fake.run).toHaveBeenLastCalledWith({
    environmentId: here,
    input: { action: "routes", removed: [route] },
  });
});

it("links to My computers when the plan's computers are in use", async () => {
  using _bridge = desktop();
  const message = "Your LibraOS plan’s computers are all in use, so workspace dev wasn’t added.";
  setup([{ kind: "error", error: { code: "too_many_computers", message } }]);
  await using _screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await page.getByRole("button", { name: "Connect as machine" }).click();
  await expect.element(page.getByRole("alert")).toHaveTextContent(`${message} Open My computers`);
  await expect
    .element(page.getByRole("link", { name: "Open My computers" }))
    .toHaveAttribute("href", expect.stringMatching(/\/computers$/));
});

it("shows why a workspace couldn't be connected", async () => {
  using _bridge = desktop();
  const message = "Workspace dev is saved, not running. Wake it, then connect again.";
  setup([{ kind: "error", error: { code: "not_running", message } }]);
  await using _screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await page.getByRole("button", { name: "Connect as machine" }).click();
  await expect.element(page.getByRole("alert")).toHaveTextContent(message);
  expect(fake.run.mock.calls.some(([call]) => call.pairingUrl !== undefined)).toBe(false);
});

/** Answers status as `status` says; other calls as `setup` does. */
function withStatus(status: () => Record<string, unknown>) {
  const run = fake.run.getMockImplementation()!;
  fake.run.mockImplementation(async (call: { input?: { action?: string } }) =>
    call.input?.action === "status"
      ? { _tag: "Success", value: { kind: "status", name: "dev", ...status() } }
      : run(call),
  );
}

it("offers Reconnect for a registered workspace whose server doesn't answer, and it pairs again", async () => {
  using _bridge = desktop();
  setup([
    { kind: "connected", name: "dev", pairingUrl: RELAY_PAIRING_URL, environmentId: "env-ws" },
  ]);
  fake.phases.set("env-ws", "reconnecting");
  withStatus(() => ({ environmentId: "env-ws", relayHostId: RELAY_HOST_ID }));
  await using _screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await expect.element(page.getByRole("button", { name: "Disconnect" })).toBeVisible();
  await page.getByRole("button", { name: "Reconnect", exact: true }).click();
  expect(fake.run).toHaveBeenCalledWith({
    environmentId: here,
    input: { name: "dev", action: "connect" },
  });
  // The same host and environment: its route stays, and the link adds it again.
  expect(fake.run).not.toHaveBeenCalledWith(REMOVED_ROUTE);
  expect(fake.run).toHaveBeenLastCalledWith({
    pairingUrl: RELAY_PAIRING_URL,
    expectedEnvironmentId: "env-ws",
    knownAddressOnly: true,
  });
});

it("Reconnect of a workspace registered again adds its new address before the old one goes (core#2268)", async () => {
  using _bridge = desktop();
  const NEW_HOST = "fedcba9876543210fedcba9876543210";
  const newLink = `https://${NEW_HOST}.relay.invalid/pair#token=PAIRCODE123&relay=https%3A%2F%2Fconsole.example&host=${NEW_HOST}&hk=KEY&dt=lrd_x`;
  setup([
    {
      kind: "connected",
      name: "dev",
      pairingUrl: newLink,
      environmentId: "env-ws",
      replacedHostIds: ["0".repeat(32), RELAY_HOST_ID],
    },
  ]);
  fake.phases.set("env-ws", "reconnecting");
  fake.routes.set("env-ws", REMOVED_ROUTE.routeId);
  withStatus(() => ({ environmentId: "env-ws", relayHostId: RELAY_HOST_ID }));
  await using _screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await page.getByRole("button", { name: "Reconnect", exact: true }).click();
  await vi.waitFor(() => expect(fake.run).toHaveBeenLastCalledWith(REMOVED_ROUTE));
  // The environment keeps an address throughout, and with it the unsent text in its chats.
  expect(fake.run.mock.calls.map(([call]) => call).filter((call) => !call.input)).toEqual([
    { pairingUrl: newLink, expectedEnvironmentId: "env-ws", knownAddressOnly: false },
    REMOVED_ROUTE,
  ]);
});

it("offers no Reconnect while the workspace's server answers", async () => {
  using _bridge = desktop();
  setup([]);
  withStatus(() => ({ environmentId: "env-ws", relayHostId: RELAY_HOST_ID }));
  await using _screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await expect.element(page.getByRole("button", { name: "Disconnect" })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Reconnect", exact: true }))
    .not.toBeInTheDocument();
});

it("shows Connect as machine when Remove disconnects the workspace but leaves its row", async () => {
  using _bridge = desktop();
  setup([]);
  let registration: string | null = "env-ws";
  withStatus(() => ({ environmentId: registration }));
  await using screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  const disconnect = page.getByRole("button", { name: "Disconnect", exact: true });
  await expect.element(disconnect).toBeEnabled();
  await screen.rerender(<AgentdWorkspaceAccess environmentId={here} name="dev" removing />);
  await expect.element(disconnect).toBeDisabled();

  registration = null;
  await screen.rerender(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await expect.element(page.getByRole("button", { name: "Connect as machine" })).toBeEnabled();
});

it("leaves a stuck Disconnect once the host is removed on My computers: Connect again", async () => {
  using _bridge = desktop();
  const NEW_HOST = "fedcba9876543210fedcba9876543210";
  const newLink = `https://${NEW_HOST}.relay.invalid/pair#token=PAIRCODE123&relay=https%3A%2F%2Fconsole.example&host=${NEW_HOST}&hk=KEY&dt=lrd_x`;
  setup([
    {
      kind: "signIn",
      name: "dev",
      userCode: "BCDF-GHJK",
      verificationUriComplete: "https://console.example/device?user_code=BCDF-GHJK",
      expiresAt: 0,
    },
    {
      kind: "connected",
      name: "dev",
      pairingUrl: newLink,
      environmentId: "env-ws",
    },
  ]);
  withStatus(() => ({
    environmentId: "env-ws",
    relayHostId: RELAY_HOST_ID,
    disconnecting: "stuck",
  }));
  const approval = Promise.withResolvers<void>();
  const run = fake.run.getMockImplementation()!;
  fake.run.mockImplementation(async (call: { input?: { action?: string } }) => {
    if (call.input?.action === "await") await approval.promise;
    return run(call);
  });
  await using _screen = await render(<AgentdWorkspaceAccess environmentId={here} name="dev" />);
  await expect.element(page.getByRole("link", { name: "Open My computers" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Disconnect" })).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Connect again" }).click();
  await expect.element(page.getByText("BCDF-GHJK")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Connecting…" })).toBeDisabled();
  await expect.element(page.getByRole("button", { name: "Disconnect" })).not.toBeInTheDocument();
  approval.resolve();
  await expect.element(page.getByRole("button", { name: "Disconnect" })).toBeVisible();
  // The removed host's route goes before the new host's link is added.
  const calls = fake.run.mock.calls.map(([call]) => call);
  const removed = calls.findIndex((call) => JSON.stringify(call) === JSON.stringify(REMOVED_ROUTE));
  const paired = calls.findIndex((call) => call.pairingUrl !== undefined);
  expect(removed).toBeGreaterThan(-1);
  expect(removed).toBeLessThan(paired);
});

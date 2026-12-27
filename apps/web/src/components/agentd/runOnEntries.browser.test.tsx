import type { AgentdWorkspace, AgentdWorkspaceDefaults } from "@t3tools/contracts/agentd";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type * as Atom from "effect/reactivity/Atom";
import { useState } from "react";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const mocks = vi.hoisted(() => ({
  primary: "env-here" as string | null,
  account: null as string | null,
  workspaces: null as { state: "listed"; workspaces: AgentdWorkspace[] } | null,
  defaults: null as AgentdWorkspaceDefaults | null,
  environments: [] as unknown[],
}));

vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: (() => mocks.primary) as never,
  useEnvironments: (() => ({ environments: mocks.environments })) as never,
}));
vi.mock("~/lib/agentdState", () => ({
  agentdEnvironment: {},
  useAgentdWorkspaces: (target: string | null) => ({ data: target ? mocks.workspaces : null }),
  useAgentdWorkspaceDefaults: (target: string | null) => ({
    data: target ? mocks.defaults : null,
  }),
}));
vi.mock("./cloudMachines", async () => {
  const { Atom } = await import("effect/reactivity");
  const { environmentCatalog } = await import("~/connection/catalog");
  return {
    cloudMachinesAtom: Atom.make<ReadonlyMap<string, { workspace: string; cloud: boolean }>>(
      new Map(),
    ),
    machineWorkspacesAtom: Atom.make([]),
    listingWorkspacesAtom: Atom.make(false),
    workspacesListedAtAtom: Atom.make<number | null>(null),
    labelledCatalogValueAtom: environmentCatalog.catalogValueAtom,
    markCloudMachine: () => {},
    forgetCloudMachine: () => {},
    noteCloudMachine: () => {},
  };
});
vi.mock("~/lib/libraosGatewayState", () => ({
  openLibraosSignInPage: () => {},
  useLibraosGateway: (target: string | null) => ({
    data: target && mocks.account ? { account: { email: mocks.account, workspace: "" } } : null,
  }),
}));

import "~/index.css";
import { act, render, stubGlobal } from "../../../test/render";
import type { DraftId } from "../../composerDraftStore";
import { AppAtomRegistryProvider, appAtomRegistry } from "../../rpc/atomRegistry";
import type { EnvironmentOption } from "../BranchToolbar.logic";
import { BranchToolbarEnvironmentSelector } from "../BranchToolbarEnvironmentSelector";
import { cloudMachinesAtom } from "./cloudMachines";
import type { CloudMachine } from "./cloudMachines.logic";
import { CloudRunConfirmHost } from "./CloudRunConfirm";
import { readCloudAccount, setRunOnTarget, useRunOnStore } from "./cloudRun";
import { addSshRequestedAtom, useRunOnEntries } from "./runOnEntries";

const HERE = EnvironmentId.make("env-here");
const DRAFT = "draft-1" as DraftId;

const LAPTOP: EnvironmentOption = {
  environmentId: HERE,
  projectId: ProjectId.make("project"),
  label: "This laptop",
  machine: "laptop",
  isPrimary: true,
};

/** A new thread on the only machine with the project, unless `machines` says more have it. */
function NewThread({
  enabled = true,
  project = null,
  machines = [LAPTOP],
}: {
  readonly enabled?: boolean;
  readonly project?: Parameters<typeof useRunOnEntries>[1];
  readonly machines?: readonly EnvironmentOption[];
}) {
  const [environmentId, setEnvironmentId] = useState(HERE);
  return (
    <>
      <BranchToolbarEnvironmentSelector
        envLocked={false}
        environmentId={environmentId}
        availableEnvironments={machines}
        {...(machines.length > 1 ? { onEnvironmentChange: setEnvironmentId } : {})}
        entries={useRunOnEntries(enabled ? DRAFT : null, project, machines, environmentId)}
      />
      <CloudRunConfirmHost />
    </>
  );
}

const show = (
  enabled?: boolean,
  project?: Parameters<typeof useRunOnEntries>[1],
  machines?: readonly EnvironmentOption[],
) =>
  render(
    <AppAtomRegistryProvider>
      <NewThread
        {...(enabled === undefined ? {} : { enabled })}
        project={project ?? null}
        {...(machines === undefined ? {} : { machines })}
      />
    </AppAtomRegistryProvider>,
  );
/** The open menus' rows, the submenu's after the menu's. */
const options = () =>
  Array.from(document.querySelectorAll('[role="menuitemradio"], [role="menuitem"]'), (element) =>
    element.textContent?.trim(),
  );
const runOn = () => page.getByRole("button", { name: "Run on" });
const choice = (name: string | RegExp) =>
  page.getByRole("menuitemradio", { name, exact: typeof name === "string" });
const otherMachines = () => page.getByRole("menuitem", { name: /^Other machines/ });
/** Closes the menu with its submenu open, which covers the menu in this small frame, and opens it. */
async function reopen() {
  await userEvent.keyboard("{Escape}");
  if (document.querySelector('[role="menu"]')) await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.querySelector('[role="menu"]')).toBeNull();
  await runOn().click();
}

/** LibraOS Engine here lists workspaces (none yet) and can open one for the signed-in account. */
function cloudOffered(pricePerHour: number | null) {
  mocks.account = "me@example.com";
  mocks.workspaces = { state: "listed", workspaces: [] };
  mocks.defaults = {
    state: "read",
    credential: "account",
    gateway: null,
    agreementAccepted: true,
    availableUsd: null,
    pricePerHour,
    limitPerDay: null,
    limitPerMonth: null,
    currency: "USD",
    canOpen: true,
    reason: null,
  };
  onTestFinished(() => {
    mocks.account = null;
    mocks.workspaces = null;
    mocks.defaults = null;
    localStorage.clear();
    useRunOnStore.setState({ targets: {}, progress: {}, resend: null, confirming: null });
  });
}

it("offers Local, and cloud workspaces and SSH under Other machines, and keeps the machine", async () => {
  using _bridge = stubGlobal("desktopBridge", {});
  await using screen = await show();
  const trigger = runOn();

  await trigger.click();
  await expect.poll(options).toEqual(["LocalThis laptop", "Other machines"]);
  await expect.element(choice(/^Local/)).toHaveAttribute("aria-checked", "true");
  await otherMachines().click();
  await expect
    .poll(options)
    .toEqual(["LocalThis laptop", "Other machines", "Cloud workspaces…", "Add SSH connection…"]);
  await page.getByRole("menuitem", { name: "Cloud workspaces…" }).click();
  await expect.poll(() => screen.router?.state.location.pathname).toBe("/machines");
  expect(screen.router?.state.location.hash).toBe("agentd-workspaces");
  await expect.element(trigger).toHaveTextContent("This laptop");

  // By keyboard too.
  await trigger.click();
  await expect.element(choice(/^Local/)).toBeVisible();
  await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowRight}");
  await expect.element(page.getByRole("menuitem", { name: "Add SSH connection…" })).toBeVisible();
  await userEvent.keyboard("{End}{Enter}");
  await expect.poll(() => screen.router?.state.location.pathname).toBe("/settings/connections");
  expect(appAtomRegistry.get(addSshRequestedAtom)).toBe(true);
  await expect.element(trigger).toHaveTextContent("This laptop");
});

it("offers no SSH in a browser, where this machine is named, not Local", async () => {
  await using _screen = await show();
  await runOn().click();
  await otherMachines().click();
  await expect.poll(options).toEqual(["This laptop", "Other machines", "Cloud workspaces…"]);
});

it("has no menu for a started thread, or with nothing to offer", async () => {
  using _bridge = stubGlobal("desktopBridge", {});
  await using started = await show(false);
  await expect.element(started.getByText("This laptop")).toBeVisible();
  expect(started.getByRole("button").elements()).toHaveLength(0);
});

it("offers Cloud first, confirms its price and limits once, and selects it in place", async () => {
  using _bridge = stubGlobal("desktopBridge", {});
  cloudOffered(0.15);
  await using screen = await show();
  const trigger = runOn();

  await trigger.click();
  await expect.poll(options).toEqual(["Cloud", "LocalThis laptop", "Other machines"]);
  await choice("Cloud").click();

  const dialog = page.getByRole("dialog");
  await expect
    .element(dialog.getByText("The workspace costs $0.15 an hour while it runs."))
    .toBeVisible();
  await expect.element(dialog.getByText("Models are billed separately.")).toBeVisible();
  await expect
    .element(
      dialog.getByText(
        "When it sits idle, the workspace is saved. A saved workspace costs nothing.",
      ),
    )
    .toBeVisible();
  await expect.element(page.getByLabelText("Limit a day (USD)")).toHaveValue("2");
  await expect.element(page.getByLabelText("Limit a month (USD)")).toHaveValue("20");
  await page.getByLabelText("Limit a day (USD)").fill("3");
  await page.getByRole("button", { name: "Use Cloud" }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(trigger).toHaveTextContent("Cloud");
  expect(screen.router?.state.location.pathname).toBe("/");
  expect(readCloudAccount("me@example.com")).toEqual({ perDay: 3, perMonth: 20 });

  // Chosen again later, it is selected with no second confirmation.
  await act(() => setRunOnTarget(DRAFT, null));
  await expect.element(trigger).toHaveTextContent("This laptop");
  await trigger.click();
  await expect.element(choice("Cloud")).toHaveAttribute("aria-checked", "false");
  await choice("Cloud").click();
  await expect.element(trigger).toHaveTextContent("Cloud");
  expect(page.getByRole("dialog").elements()).toHaveLength(0);
  await trigger.click();
  await expect.element(choice("Cloud")).toHaveAttribute("aria-checked", "true");
});

it("offers Cloud while only the agreement is missing, as the Send asks for it (core#2161)", async () => {
  using _bridge = stubGlobal("desktopBridge", {});
  cloudOffered(0.15);
  mocks.defaults = {
    ...(mocks.defaults as Extract<AgentdWorkspaceDefaults, { state: "read" }>),
    agreementAccepted: false,
    canOpen: false,
    reason: "eula_not_accepted",
  };
  await using _screen = await show();
  const trigger = runOn();

  await trigger.click();
  await expect.poll(options).toEqual(["Cloud", "LocalThis laptop", "Other machines"]);
  await choice("Cloud").click();
  await expect
    .element(page.getByText("The workspace costs $0.15 an hour while it runs."))
    .toBeVisible();
  await page.getByRole("button", { name: "Use Cloud" }).click();
  await expect.element(trigger).toHaveTextContent("Cloud");
});

it("says plainly when the price isn't known, and Cancel leaves the machine chosen", async () => {
  using _bridge = stubGlobal("desktopBridge", {});
  cloudOffered(null);
  await using _screen = await show();
  const trigger = runOn();

  await trigger.click();
  await choice("Cloud").click();
  await expect
    .element(page.getByText("LibraOS hasn’t said what the workspace costs while it runs yet."))
    .toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(trigger).toHaveTextContent("This laptop");
  expect(readCloudAccount("me@example.com")).toBeNull();
});

it("says that model use counts towards the limits only on the person's own gateway (core#2146)", async () => {
  using _bridge = stubGlobal("desktopBridge", {});
  const note = page.getByText(
    /On your own gateway, model use counts towards the limit as well as machine time\./,
  );
  cloudOffered(0.15);
  await using _screen = await show();
  await runOn().click();
  await choice("Cloud").click();
  await expect.element(page.getByText(/At a limit the workspace is saved/)).toBeVisible();
  expect(note.elements()).toHaveLength(0);
  await page.getByRole("button", { name: "Cancel" }).click();

  mocks.defaults = {
    ...(mocks.defaults as Extract<AgentdWorkspaceDefaults, { state: "read" }>),
    provider: "gateway",
    credential: "key_file",
    gateway: "https://gateway.example.com",
  };
  await runOn().click();
  await choice("Cloud").click();
  await expect.element(note).toBeVisible();
  await expect.element(page.getByLabelText("Limit a day (USD)")).toHaveValue("2");
  await expect.element(page.getByLabelText("Limit a month (USD)")).toHaveValue("20");
});

/** Another machine saved here, without the project. */
const machine = (id: string, label: string, phase: string) => ({
  environmentId: EnvironmentId.make(id),
  label,
  connection: { phase },
  serverConfig: { environment: { platform: { machine: "server" } }, settings: {} },
});

it("lists every other machine under Other machines, and says why one can't take it", async () => {
  mocks.environments = [
    machine("env-here", "This laptop", "connected"),
    machine("env-box", "Build box", "connected"),
    machine("env-old", "Old laptop", "offline"),
  ];
  onTestFinished(() => {
    mocks.environments = [];
    useRunOnStore.setState({ targets: {}, progress: {}, resend: null, confirming: null });
  });
  const repository = {
    environmentId: HERE,
    repositoryIdentity: { locator: { remoteUrl: "https://github.com/example/app.git" } },
  } as never;
  await using screen = await show(true, repository);
  const trigger = runOn();

  await trigger.click();
  await otherMachines().click();
  await expect
    .poll(options)
    .toEqual([
      "This laptop",
      "Other machines",
      "Build box",
      "Old laptopNot connected",
      "Cloud workspaces…",
    ]);
  await expect.element(choice(/Old laptop/)).toHaveAttribute("aria-disabled", "true");
  await choice("Build box").click();
  await expect.element(trigger).toHaveTextContent("Build box");
  expect(useRunOnStore.getState().targets[DRAFT]).toEqual({
    kind: "machine",
    environmentId: "env-box",
  });
  expect(screen.router?.state.location.pathname).toBe("/");
  // The submenu says what was picked in it.
  await trigger.click();
  await expect.element(otherMachines()).toHaveTextContent("Other machinesBuild box");
});

it("says a project with no Git remote can't be cloned on another machine", async () => {
  mocks.environments = [machine("env-box", "Build box", "connected")];
  onTestFinished(() => {
    mocks.environments = [];
  });
  await using _screen = await show(true, {
    environmentId: HERE,
    repositoryIdentity: null,
  } as never);
  await runOn().click();
  await otherMachines().click();
  await expect
    .poll(options)
    .toEqual([
      "This laptop",
      "Other machines",
      "Build boxThis project has no Git remote to clone there",
      "Cloud workspaces…",
    ]);
});

const CLOUD = EnvironmentId.make("env-cloud");
// Writable in this file's stand-in for the module.
const machinesHere = cloudMachinesAtom as unknown as Atom.Writable<
  ReadonlyMap<EnvironmentId, CloudMachine>
>;
const cloudMachine: EnvironmentOption = {
  environmentId: CLOUD,
  projectId: ProjectId.make("project-there"),
  label: "Cloud",
  machine: "server",
  isPrimary: false,
};

/** The person's Cloud workspace, connected here as a machine that has the project. */
function cloudConnected(phase = "connected") {
  mocks.environments = [
    machine("env-here", "This laptop", "connected"),
    machine("env-cloud", "Cloud", phase),
    machine("env-ssh", "devbox", "connected"),
  ];
  appAtomRegistry.set(machinesHere, new Map([[CLOUD, { workspace: "cloud", cloud: true }]]));
  onTestFinished(() => {
    mocks.environments = [];
    appAtomRegistry.set(machinesHere, new Map());
  });
}

it("lists a connected Cloud workspace once, as Cloud, and choosing it selects that machine", async () => {
  using _bridge = stubGlobal("desktopBridge", {});
  cloudConnected();
  const repository = {
    environmentId: HERE,
    repositoryIdentity: { locator: { remoteUrl: "https://github.com/example/app.git" } },
  } as never;
  const ssh: EnvironmentOption = {
    environmentId: EnvironmentId.make("env-ssh"),
    projectId: ProjectId.make("project-ssh"),
    label: "devbox",
    machine: "server",
    isPrimary: false,
  };
  await using _screen = await show(true, repository, [LAPTOP, cloudMachine, ssh]);
  const trigger = runOn();

  await trigger.click();
  await expect.poll(options).toEqual(["Cloud", "LocalThis laptop", "Other machines"]);
  await otherMachines().click();
  // The SSH machine stays as it was; the workspace is not there a second time.
  await expect
    .poll(options)
    .toEqual([
      "Cloud",
      "LocalThis laptop",
      "Other machines",
      "devbox",
      "Cloud workspaces…",
      "Add SSH connection…",
    ]);
  await reopen();
  await choice("Cloud").click();
  // No price to confirm and no steps to run: the draft is now on that machine.
  expect(page.getByRole("dialog").elements()).toHaveLength(0);
  expect(useRunOnStore.getState().targets).toEqual({});
  await expect.element(trigger).toHaveTextContent("Cloud");
  await trigger.click();
  await expect.element(choice("Cloud")).toHaveAttribute("aria-checked", "true");
  await expect.element(choice(/^Local/)).toHaveAttribute("aria-checked", "false");
});

it("asks LibraOS Engine first while it hasn't said where new workspaces open (core#2145)", async () => {
  using _bridge = stubGlobal("desktopBridge", {});
  cloudOffered(0.15);
  cloudConnected();
  appAtomRegistry.set(
    machinesHere,
    new Map([[CLOUD, { workspace: "cloud", cloud: true, guessed: true }]]),
  );
  localStorage.setItem(
    "libraos:run-on-cloud:v1",
    JSON.stringify({ "me@example.com": { perDay: 2, perMonth: 20 } }),
  );
  await using _screen = await show(true, null, [LAPTOP, cloudMachine]);

  await runOn().click();
  await choice("Cloud").click();
  // Not the machine itself: Cloud's steps pick the workspace once Engine says.
  expect(useRunOnStore.getState().targets[DRAFT]).toEqual({
    kind: "cloud",
    account: "me@example.com",
  });
});

it("wakes a saved Cloud workspace through Cloud's steps, still listing it once", async () => {
  using _bridge = stubGlobal("desktopBridge", {});
  cloudOffered(0.15);
  cloudConnected("offline");
  localStorage.setItem(
    "libraos:run-on-cloud:v1",
    JSON.stringify({ "me@example.com": { perDay: 2, perMonth: 20 } }),
  );
  await using _screen = await show(true, null, [LAPTOP, cloudMachine]);

  await runOn().click();
  await otherMachines().click();
  await expect
    .poll(options)
    .toEqual([
      "Cloud",
      "LocalThis laptop",
      "Other machines",
      "devboxThis project has no Git remote to clone there",
      "Cloud workspaces…",
      "Add SSH connection…",
    ]);
  await reopen();
  await choice("Cloud").click();
  expect(useRunOnStore.getState().targets[DRAFT]).toEqual({
    kind: "cloud",
    account: "me@example.com",
  });
});

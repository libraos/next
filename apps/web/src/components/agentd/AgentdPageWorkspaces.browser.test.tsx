import {
  EnvironmentId,
  type AgentdWorkspace,
  type AgentdWorkspaceActionInput,
  type AgentdWorkspaceDefaults,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";

const fake = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const fake = {
    defaults: { state: "unsupported" } as AgentdWorkspaceDefaults,
    workspaces: [] as AgentdWorkspace[],
    listeners,
    /** Engine's list as read again, re-rendering the page that reads it. */
    list(next: AgentdWorkspace[]) {
      fake.workspaces = next;
      for (const listener of listeners) listener();
    },
    run: vi.fn(),
    keyRun: vi.fn(),
    accessRun: vi.fn(),
    refreshed: vi.fn(),
    listRefreshed: vi.fn(),
  };
  return fake;
});

vi.mock("~/lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    fake.listeners.add(listener);
    return () => void fake.listeners.delete(listener);
  };
  const allowed = Atom.make(true);
  return {
    agentdEnvironment: {
      workspaceAction: { permissionAtom: () => allowed },
      workspaceGatewayKey: { key: true },
      workspaceAgentAccess: { access: true, permissionAtom: () => allowed },
    },
    useAgentdWorkspaces: () => ({
      data: {
        state: "listed",
        workspaces: useSyncExternalStore(subscribe, () => fake.workspaces),
      },
      error: null,
      refresh: fake.listRefreshed,
    }),
    useAgentdWorkspaceDefaults: () => ({ data: fake.defaults, refresh: fake.refreshed }),
  };
});
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: (command: { key?: boolean; access?: boolean }) =>
    command.key ? fake.keyRun : command.access ? fake.accessRun : fake.run,
}));

import { AgentdPageWorkspaces } from "./AgentdPageWorkspaces";

const here = EnvironmentId.make("env-here");
const READ: Extract<AgentdWorkspaceDefaults, { state: "read" }> = {
  state: "read",
  credential: "account",
  gateway: "https://gateway.example.com",
  agreementAccepted: true,
  availableUsd: 12.5,
  pricePerHour: 0.1,
  limitPerDay: 20,
  limitPerMonth: null,
  currency: "USD",
  canOpen: true,
  reason: null,
};

function setup(defaults: AgentdWorkspaceDefaults, workspaces: AgentdWorkspace[] = []) {
  fake.defaults = defaults;
  fake.workspaces = workspaces;
  fake.run.mockReset().mockResolvedValue({
    _tag: "Success",
    value: { kind: "error", error: { code: "failed", message: "stand-in" } },
  });
  fake.refreshed.mockReset();
  fake.keyRun.mockReset().mockResolvedValue({ _tag: "Success", value: { kind: "done" } });
  fake.accessRun.mockReset();
  fake.listRefreshed.mockReset();
  return render(
    <AppAtomRegistryProvider>
      <AgentdPageWorkspaces environmentId={here} />
    </AppAtomRegistryProvider>,
  );
}

const sent = () => fake.run.mock.calls.map(([{ input }]) => input as AgentdWorkspaceActionInput);

it("shows the price and the room left, and opens with the default spending limit", async () => {
  await using _screen = await setup(READ);
  await expect.element(page.getByText(/\$0\.10 an hour while running/)).toBeVisible();
  await expect.element(page.getByText(/\$12\.50 available/)).toBeVisible();
  await expect.element(page.getByLabelText("Spending limit (USD)")).toHaveValue("20");
  await page.getByRole("button", { name: "Open workspace" }).click();
  expect(sent()).toEqual([{ name: "dev", action: "open", limit: { per: "day", usd: 20 } }]);
});

it("sends the limit the person typed, and won't open without one", async () => {
  await using _screen = await setup({ ...READ, limitPerDay: null, pricePerHour: null });
  await expect.element(page.getByText(/The gateway hasn’t named a price\./)).toBeVisible();
  const open = page.getByRole("button", { name: "Open workspace" });
  await expect.element(open).toBeDisabled();
  await page.getByLabelText("Spending limit (USD)").fill("7.5");
  await open.click();
  expect(sent()).toEqual([{ name: "dev", action: "open", limit: { per: "day", usd: 7.5 } }]);
});

it("says why a workspace can't be opened and keeps Open off", async () => {
  await using _screen = await setup({
    ...READ,
    credential: "none",
    canOpen: false,
    reason: "no_credential",
  });
  await expect
    .element(page.getByText("Save a gateway key above to open a workspace."))
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Open workspace" })).toBeDisabled();
});

it("says the gateway has workspaces turned off, with no form to open one", async () => {
  await using _screen = await setup({
    ...READ,
    credential: "key_file",
    canOpen: false,
    reason: "workspaces_unavailable",
  });
  await expect
    .element(page.getByText("The connected Computing Gateway has workspaces turned off."))
    .toBeVisible();
  await expect.element(page.getByLabelText("Name")).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("button", { name: "Open workspace" }))
    .not.toBeInTheDocument();
  // Another gateway may offer them: its key can still be changed.
  await expect.element(page.getByRole("button", { name: "Remove key" })).toBeVisible();
});

it("says the same when the gateway refuses an open for having no workspaces", async () => {
  await using _screen = await setup(READ);
  fake.run.mockResolvedValue({
    _tag: "Success",
    value: { kind: "error", error: { code: "workspaces_unavailable", message: "501" } },
  });
  await page.getByRole("button", { name: "Open workspace" }).click();
  await expect
    .element(page.getByText("The connected Computing Gateway has workspaces turned off."))
    .toBeVisible();
});

it("saves a gateway key from the page and reads the defaults again", async () => {
  await using _screen = await setup({
    ...READ,
    credential: "none",
    gateway: null,
    canOpen: false,
    reason: "no_credential",
  });
  const save = page.getByRole("button", { name: "Save key" });
  await expect.element(save).toBeDisabled();
  await page.getByLabelText("Gateway address").fill("https://gateway.example.com");
  await page.getByLabelText("Gateway key", { exact: true }).fill("cg-example-key");
  await save.click();
  expect(fake.keyRun.mock.calls.map(([{ input }]) => input)).toEqual([
    { action: "set", url: "https://gateway.example.com", key: "cg-example-key" },
  ]);
  await expect.element(page.getByLabelText("Gateway key", { exact: true })).toHaveValue("");
  expect(fake.refreshed).toHaveBeenCalledTimes(1);
});

it("shows Engine's reason when the key isn't saved", async () => {
  await using _screen = await setup({ ...READ, credential: "none", gateway: null });
  fake.keyRun.mockResolvedValue({
    _tag: "Success",
    value: { kind: "error", error: { code: "failed", message: "The gateway refused the key." } },
  });
  await page.getByLabelText("Gateway address").fill("https://gateway.example.com");
  await page.getByLabelText("Gateway key", { exact: true }).fill("cg-example-key");
  await page.getByRole("button", { name: "Save key" }).click();
  await expect.element(page.getByText("The gateway refused the key.")).toBeVisible();
  expect(fake.refreshed).not.toHaveBeenCalled();
});

it("names the gateway a saved key is for and removes the key", async () => {
  await using _screen = await setup({ ...READ, credential: "key_file" });
  await expect
    .element(page.getByText("Workspaces open with a key for https://gateway.example.com."))
    .toBeVisible();
  await page.getByRole("button", { name: "Remove key" }).click();
  expect(fake.keyRun.mock.calls.map(([{ input }]) => input)).toEqual([{ action: "clear" }]);
});

it("asks for a name only with an Engine that can't say its defaults", async () => {
  await using _screen = await setup({ state: "unsupported" });
  await expect.element(page.getByLabelText(/Spending limit/)).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Open workspace" }).click();
  expect(sent()).toEqual([{ name: "dev", action: "open" }]);
});

const HERE = { gitName: "Ana Example", gitEmail: "ana@example.com", githubAccount: "ana-example" };
const bring = () =>
  page.getByRole("checkbox", { name: "Bring GitHub sign-in (ana-example) into this workspace" });

it("names the git identity it will set and opens without GitHub until the person ticks it", async () => {
  await using _screen = await setup({ ...READ, here: HERE });
  await expect
    .element(page.getByText(/Commits inside use Ana Example <ana@example\.com> from this computer/))
    .toBeVisible();
  await expect.element(bring()).not.toBeChecked();
  await expect.element(page.getByText(/works for tasks inside until you remove it/)).toBeVisible();
  await page.getByRole("button", { name: "Open workspace" }).click();
  expect(sent()).toEqual([{ name: "dev", action: "open", limit: { per: "day", usd: 20 } }]);
});

it("asks to bring the GitHub sign-in in only once the person ticks it", async () => {
  await using _screen = await setup({ ...READ, here: HERE });
  await bring().click();
  await page.getByRole("button", { name: "Open workspace" }).click();
  expect(sent()).toEqual([
    { name: "dev", action: "open", limit: { per: "day", usd: 20 }, copyGithub: true },
  ]);
});

it("offers no GitHub confirm when this computer has no GitHub sign-in", async () => {
  await using _screen = await setup({ ...READ, here: { ...HERE, githubAccount: null } });
  await expect.element(page.getByText(/Commits inside use Ana Example/)).toBeVisible();
  await expect.element(page.getByRole("checkbox")).not.toBeInTheDocument();
});

it("says nothing of a git identity this computer doesn't have", async () => {
  await using _screen = await setup({ ...READ, here: { ...HERE, gitName: "", gitEmail: "" } });
  await expect.element(bring()).toBeVisible();
  await expect.element(page.getByText(/Commits inside use/)).not.toBeInTheDocument();
});

it("shows on the opened workspace's card what was filled in, what failed and what's still to set", async () => {
  await using _screen = await setup({ ...READ, here: HERE });
  fake.run.mockResolvedValue({
    _tag: "Success",
    value: {
      kind: "workspace",
      workspace: { ...SAVED, name: "dev", state: "running", localKey: false },
      toSet: [
        {
          item: "model_sign_in",
          reason: "No model sign-in inside.",
          oneOf: true,
          commands: [
            { where: "inside", command: "claude" },
            { where: "inside", command: "codex login" },
          ],
        },
      ],
      filled: [
        { item: "git-identity", error: { code: "unreachable", message: "It didn't answer." } },
        { item: "github-token", error: null },
      ],
    },
  });
  fake.listRefreshed.mockImplementation(() =>
    fake.list([{ ...SAVED, name: "dev", state: "running", localKey: false }]),
  );
  await page.getByRole("button", { name: "Open workspace" }).click();
  const card = page.getByRole("listitem").filter({ hasText: "dev" });
  await expect.element(card.getByText(/Couldn’t set the git identity inside/)).toBeVisible();
  await expect.element(card.getByText("It didn't answer.")).toBeVisible();
  await expect.element(card.getByText("GitHub sign-in brought in.")).toBeVisible();
  await expect.element(card.getByText("Still to set inside")).toBeVisible();
  await expect.element(card.getByText("No model sign-in inside.")).toBeVisible();
  await expect.element(card.getByText("codex login")).toBeVisible();
  await expect
    .element(card.getByText(/Any one of these, in the workspace’s Terminal/))
    .toBeVisible();
});

it("shows nothing more after an open with nothing left to set", async () => {
  await using _screen = await setup(READ);
  fake.run.mockResolvedValue({
    _tag: "Success",
    value: {
      kind: "workspace",
      workspace: { ...SAVED, name: "dev", state: "running", localKey: false },
      toSet: [],
      filled: [{ item: "git-identity", error: null }],
    },
  });
  fake.listRefreshed.mockImplementation(() =>
    fake.list([{ ...SAVED, name: "dev", state: "running", localKey: false }]),
  );
  await page.getByRole("button", { name: "Open workspace" }).click();
  const card = page.getByRole("listitem").filter({ hasText: "dev" });
  await expect.element(card.getByText("Git identity set from this computer.")).toBeVisible();
  await expect.element(card.getByText("Still to set inside")).not.toBeInTheDocument();
});

it("keeps Wake on a saved workspace's card and Remove behind its name and the question", async () => {
  await using _screen = await setup(READ, [
    {
      name: "docs",
      state: "saved",
      repo: null,
      problem: null,
      spentToday: null,
      spentMonth: null,
      limitPerDay: 20,
      limitPerMonth: null,
      limitReached: null,
      pricePerHour: null,
      currency: "USD",
      localKey: true,
    },
  ]);
  await expect.element(page.getByRole("button", { name: "Wake", exact: true })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Remove", exact: true }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "docs", exact: true }).click();
  await page
    .getByRole("region", { name: "Details of docs" })
    .getByRole("button", { name: "Remove", exact: true })
    .click();
  expect(sent()).toEqual([]);
  await expect.element(page.getByText("Remove the workspace docs?")).toBeVisible();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click();
  expect(sent()).toEqual([{ name: "docs", action: "rm" }]);
});

const SAVED: AgentdWorkspace = {
  name: "docs",
  state: "saved",
  repo: null,
  problem: null,
  spentToday: null,
  spentMonth: null,
  limitPerDay: 20,
  limitPerMonth: null,
  limitReached: null,
  pricePerHour: null,
  currency: "USD",
  localKey: true,
};

const accessSent = () => fake.accessRun.mock.calls.map(([{ input }]) => input);
const answer = (value: unknown) => fake.accessRun.mockResolvedValue({ _tag: "Success", value });
const details = () => page.getByRole("region", { name: "Details of docs" });
const aiSwitch = () => details().getByRole("switch", { name: "Allow AI sessions" });

it("turns AI sessions on only after saying what they may do, then reads the card again", async () => {
  await using _screen = await setup(READ, [{ ...SAVED, agentAccess: false, openedBy: "person" }]);
  answer({ kind: "set", agentAccess: true });
  await page.getByRole("button", { name: "docs", exact: true }).click();
  await expect.element(aiSwitch()).not.toBeChecked();
  await aiSwitch().click();
  const ask = page.getByRole("alertdialog");
  await expect.element(ask.getByText(/run commands inside it/)).toBeVisible();
  expect(accessSent()).toEqual([]);
  await ask.getByRole("button", { name: "Allow", exact: true }).click();
  expect(accessSent()).toEqual([{ name: "docs", on: true }]);
  await expect.element(aiSwitch()).toBeChecked();
  expect(fake.listRefreshed).toHaveBeenCalledTimes(1);
});

it("follows the list once it reads the switch again, a change made at a terminal included", async () => {
  await using _screen = await setup(READ, [{ ...SAVED, agentAccess: false }]);
  answer({ kind: "set", agentAccess: true });
  fake.listRefreshed.mockImplementation(() => fake.list([{ ...SAVED, agentAccess: true }]));
  await page.getByRole("button", { name: "docs", exact: true }).click();
  await aiSwitch().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Allow", exact: true }).click();
  await expect.element(aiSwitch()).toBeChecked();
  fake.list([{ ...SAVED, agentAccess: false }]);
  await expect.element(aiSwitch()).not.toBeChecked();
});

it("keeps AI sessions off when the person cancels the question", async () => {
  await using _screen = await setup(READ, [{ ...SAVED, agentAccess: false }]);
  await page.getByRole("button", { name: "docs", exact: true }).click();
  await aiSwitch().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
  expect(accessSent()).toEqual([]);
  await expect.element(aiSwitch()).not.toBeChecked();
});

it("turns AI sessions off without asking", async () => {
  await using _screen = await setup(READ, [{ ...SAVED, agentAccess: true }]);
  answer({ kind: "set", agentAccess: false });
  await page.getByRole("button", { name: "docs", exact: true }).click();
  await expect.element(aiSwitch()).toBeChecked();
  await aiSwitch().click();
  expect(accessSent()).toEqual([{ name: "docs", on: false }]);
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  await expect.element(aiSwitch()).not.toBeChecked();
  expect(fake.listRefreshed).toHaveBeenCalledTimes(1);
});

it("shows no AI sessions row for an Engine that doesn't report the switch", async () => {
  await using _screen = await setup(READ, [SAVED]);
  await page.getByRole("button", { name: "docs", exact: true }).click();
  await expect.element(details().getByRole("button", { name: "Remove" })).toBeVisible();
  await expect.element(details().getByText("Allow AI sessions")).not.toBeInTheDocument();
  await expect.element(page.getByText("Opened by an AI session.")).not.toBeInTheDocument();
});

it("says a workspace was opened by an AI session", async () => {
  await using _screen = await setup(READ, [{ ...SAVED, agentAccess: true, openedBy: "agent" }]);
  await expect.element(page.getByText("Opened by an AI session.")).toBeVisible();
});

it("says to turn AI sessions on at the person's own terminal when Engine refuses it here", async () => {
  await using _screen = await setup(READ, [{ ...SAVED, agentAccess: false }]);
  answer({
    kind: "error",
    error: { code: "agent_not_allowed", message: "refused: its input is no terminal" },
  });
  await page.getByRole("button", { name: "docs", exact: true }).click();
  await aiSwitch().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Allow", exact: true }).click();
  await expect
    .element(details().getByText(/libraos-engine workspace set docs agent-access on/))
    .toBeVisible();
  await expect.element(aiSwitch()).not.toBeChecked();
  expect(fake.listRefreshed).toHaveBeenCalledTimes(1);
});

it("says in plain words why Engine refused, for the switch and the card's actions", async () => {
  await using _screen = await setup(READ, [{ ...SAVED, agentAccess: true }]);
  answer({ kind: "error", error: { code: "not_workspace_person", message: "not yours" } });
  await page.getByRole("button", { name: "docs", exact: true }).click();
  await aiSwitch().click();
  await expect
    .element(details().getByText("Only the person who opened this workspace can change that."))
    .toBeVisible();
  fake.run.mockResolvedValue({
    _tag: "Success",
    value: { kind: "error", error: { code: "agent_rate_limited", message: "past 6 an hour" } },
  });
  await page.getByRole("button", { name: "Wake", exact: true }).click();
  await expect
    .element(page.getByText(/AI sessions have saved or woken this workspace too often/))
    .toBeVisible();
});

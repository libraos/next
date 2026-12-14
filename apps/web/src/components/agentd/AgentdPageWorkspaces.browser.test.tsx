import {
  EnvironmentId,
  type AgentdWorkspace,
  type AgentdWorkspaceActionInput,
  type AgentdWorkspaceDefaults,
} from "@t3tools/contracts";
import type { ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { fakeTimers, render } from "../../../test/render";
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
    disclosureRun: vi.fn(),
    refreshed: vi.fn(),
    listRefreshed: vi.fn(),
    // The GitHub repository of the project the page opened over.
    project: null as string | null,
    /** The LibraOS status; null while unread, which never asks to sign in. */
    libraos: null as { connected: boolean; account?: { email: string } | null } | null,
    signIn: vi.fn(),
    /** Engine's cloud account read; `problem: "setup"` is an Engine never given the account. */
    cloud: null as {
      supported: boolean;
      problem: string | null;
      canConfigure?: boolean;
      setupUrl?: string | null;
    } | null,
    signInStart: vi.fn(),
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
      workspaceAgentAccessDisclosure: { disclosure: true },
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
    useAgentdCloudAccount: () => ({ data: fake.cloud, refresh: fake.refreshed }),
    useAgentdCloudSetup: (cwd: string | null) => ({
      data: cwd === null ? null : { project: fake.project },
    }),
  };
});
vi.mock("~/lib/libraosGatewayState", () => ({
  useLibraosGateway: () => ({ data: fake.libraos }),
  useLibraosSignIn: () => ({ canChange: true, view: null, start: fake.signIn }),
  useLibraosGatewayCommands: () => ({
    canChange: true,
    signInStart: fake.signInStart,
    signInWait: () => new Promise(() => {}),
    signInCancel: vi.fn(),
  }),
  openLibraosSignInPage: () => {},
}));
vi.mock("./taskPlan", () => ({ useTaskDirectory: () => ({ cwd: "/repo" }) }));
// Stubbed whole: it and AgentdWorkspaceAccess import each other, and a partial mock of one in a
// cycle hangs the run.
vi.mock("./AgentdWorkspaceCredentials", () => ({ AgentdWorkspaceCredentials: () => null }));
// A running card's Terminal, dash and Credentials, down to the update its credentials report.
vi.mock("./AgentdWorkspaceAccess", async (importOriginal) => {
  const real = await importOriginal<typeof import("./AgentdWorkspaceAccess")>();
  return {
    ...real,
    AgentdWorkspaceAccess: (props: {
      name: string;
      open?: boolean;
      details?: ReactNode;
      onCredentialUpdated?: (item: "git-identity" | "github-token" | "model-key") => void;
    }) =>
      props.open ? (
        <real.WorkspaceDetails name={props.name}>
          <button type="button" onClick={() => props.onCredentialUpdated?.("git-identity")}>
            Set {props.name} git identity
          </button>
          <button type="button" onClick={() => props.onCredentialUpdated?.("github-token")}>
            Set {props.name} GitHub
          </button>
          {props.details}
        </real.WorkspaceDetails>
      ) : null,
  };
});
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: (command: { key?: boolean; access?: boolean; disclosure?: boolean }) =>
    command.key
      ? fake.keyRun
      : command.access
        ? fake.accessRun
        : command.disclosure
          ? fake.disclosureRun
          : fake.run,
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

function setup(
  defaults: AgentdWorkspaceDefaults,
  workspaces: AgentdWorkspace[] = [],
  project: string | null = null,
) {
  fake.defaults = defaults;
  fake.workspaces = workspaces;
  fake.project = project;
  fake.libraos = null;
  fake.cloud = null;
  fake.signInStart.mockReset().mockResolvedValue({
    _tag: "Success",
    value: { userCode: "ABCD-1234", verificationUriComplete: "https://console.example/device" },
  });
  fake.run.mockReset().mockResolvedValue({
    _tag: "Success",
    value: { kind: "error", error: { code: "failed", message: "stand-in" } },
  });
  fake.refreshed.mockReset();
  fake.keyRun.mockReset().mockResolvedValue({ _tag: "Success", value: { kind: "done" } });
  fake.accessRun.mockReset();
  // An Engine before `--disclosure` unless a test says otherwise: today's question and refusal.
  fake.disclosureRun
    .mockReset()
    .mockResolvedValue({ _tag: "Success", value: { kind: "unsupported" } });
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
  // No price to state: the line says what is known and never ends a sentence twice.
  await expect
    .element(
      page.getByText("$12.50 available. At the limit the workspace is saved and its disk is kept."),
    )
    .toBeVisible();
  const open = page.getByRole("button", { name: "Open workspace" });
  await expect.element(open).toBeDisabled();
  await page.getByLabelText("Spending limit (USD)").fill("7.5");
  await open.click();
  expect(sent()).toEqual([{ name: "dev", action: "open", limit: { per: "day", usd: 7.5 } }]);
});

const NO_SOURCE: AgentdWorkspaceDefaults = {
  ...READ,
  credential: "none",
  gateway: null,
  canOpen: false,
  reason: "no_credential",
};
const settingsLink = (name: string) => page.getByRole("link", { name });

it("with nothing to open a workspace with, shows no form and points to Settings", async () => {
  await using _screen = await setup(NO_SOURCE);
  await expect
    .element(page.getByText(/Nothing on this computer can open a workspace yet\./))
    .toBeVisible();
  await expect
    .element(settingsLink("Set it in Settings"))
    .toHaveAttribute("href", "/settings/workers#workers-workspaces");
  await expect
    .element(page.getByRole("button", { name: "Open workspace" }))
    .not.toBeInTheDocument();
  await expect.element(page.getByLabelText("Gateway key", { exact: true })).not.toBeInTheDocument();
});

it("signed in but Engine was never given the account, finishes the sign-in with no key to type", async () => {
  await using _screen = await setup(NO_SOURCE);
  fake.libraos = { connected: true, account: { email: "ana@example.com" } };
  fake.cloud = {
    supported: true,
    problem: "setup",
    canConfigure: true,
    setupUrl: "https://cloud-api.libraos.com",
  };
  fake.list([]);
  await expect.element(page.getByText("Sign-in didn’t finish on this computer")).toBeVisible();
  await expect.element(page.getByLabelText("Gateway key", { exact: true })).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("button", { name: "Open workspace" }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "Finish sign-in" }).click();
  expect(fake.signInStart).toHaveBeenCalledWith({
    environmentId: here,
    input: { purpose: "cloud" },
  });
  await expect.element(page.getByText(/finish signing in.*ABCD-1234/)).toBeVisible();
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
  // Another gateway may offer them: Settings changes it.
  await expect.element(settingsLink("Change")).toBeVisible();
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

it("signed out of LibraOS with no gateway key, says workspaces need the account and names the other way", async () => {
  await using _screen = await setup(NO_SOURCE);
  fake.libraos = { connected: false };
  fake.list([]);
  await expect.element(page.getByText("This needs a LibraOS account")).toBeVisible();
  await expect.element(page.getByText(/keeps running while this computer is off/)).toBeVisible();
  await page.getByRole("button", { name: "Sign in to LibraOS" }).click();
  expect(fake.signIn).toHaveBeenCalledOnce();
  await expect
    .element(page.getByText(/Workspaces can also open on a gateway of your own\./))
    .toBeVisible();
  await expect.element(page.getByLabelText("Gateway key", { exact: true })).not.toBeInTheDocument();
});

it("asks for no LibraOS account when another gateway's key opens workspaces", async () => {
  await using _screen = await setup({ ...READ, credential: "key_file" });
  fake.libraos = { connected: false };
  fake.list([]);
  await expect
    .element(page.getByText(/New workspaces open on your gateway at gateway\.example\.com\./))
    .toBeVisible();
  await expect.element(page.getByText("This needs a LibraOS account")).not.toBeInTheDocument();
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

it("checks out the project's repository, or the one typed, in the old-Engine form too", async () => {
  await using _screen = await setup({ state: "unsupported" }, [], "example/app");
  const repo = page.getByLabelText("Repository to check out (optional)");
  await expect.element(repo).toHaveValue("example/app");
  const open = page.getByRole("button", { name: "Open workspace" });
  await open.click();
  await repo.fill("not a repository");
  await expect
    .element(page.getByText("Enter the repository as OWNER/REPO, or leave it empty."))
    .toBeVisible();
  await expect.element(open).toBeDisabled();
  await repo.fill("example/other");
  await page.getByLabelText("New workspace").fill("second");
  await open.click();
  expect(sent()).toEqual([
    { name: "dev", action: "open", repo: "example/app" },
    { name: "second", action: "open", repo: "example/other" },
  ]);
});

it("sends the repository beside the spending limit and the GitHub tick, and none when left empty", async () => {
  await using _screen = await setup({ ...READ, here: HERE }, [], "example/app");
  await bring().click();
  await page.getByRole("button", { name: "Open workspace" }).click();
  await page.getByLabelText("Repository to check out (optional)").fill("");
  await page.getByLabelText("New workspace").fill("second");
  await page.getByRole("button", { name: "Open workspace" }).click();
  expect(sent()).toEqual([
    {
      name: "dev",
      action: "open",
      limit: { per: "day", usd: 20 },
      repo: "example/app",
      copyGithub: true,
    },
    { name: "second", action: "open", limit: { per: "day", usd: 20 }, copyGithub: true },
  ]);
});

const OPENED: AgentdWorkspace = {
  name: "dev",
  state: "running",
  repo: "example/app",
  problem: null,
  spentToday: 0,
  spentMonth: 0,
  limitPerDay: 20,
  limitPerMonth: null,
  limitReached: null,
  pricePerHour: 0.1,
  currency: "USD",
  localKey: true,
};

/** An entry of open's or wake's `to_set`, as the server passes it on. */
const toSet = (item: "github" | "model_sign_in", reason = `${item} is still to set.`) => ({
  item,
  reason,
  oneOf: true,
  commands: [],
});

it("says when open skipped the repository's checkout for want of a GitHub sign-in, and how to finish it", async () => {
  await using _screen = await setup(READ, [], "example/app");
  fake.run.mockResolvedValue({
    _tag: "Success",
    value: {
      kind: "workspace",
      workspace: OPENED,
      toSet: [toSet("github"), toSet("model_sign_in")],
    },
  });
  await page.getByRole("button", { name: "Open workspace" }).click();
  await expect.element(page.getByText(/example\/app isn’t checked out in dev yet/)).toBeVisible();
  await expect.element(page.getByText(/GitHub isn’t signed in inside it/)).toBeVisible();
  await expect
    .element(
      page.getByText(
        "test -d src/app || gh repo clone example/app src/app && libraos-engine workspace setup --repo src/app",
      ),
    )
    .toBeVisible();
});

it("still gives the clone step when the ticked GitHub sign-in came in after the open", async () => {
  await using _screen = await setup({ ...READ, here: HERE }, [], "example/app");
  fake.run.mockResolvedValue({
    _tag: "Success",
    value: {
      kind: "workspace",
      workspace: OPENED,
      toSet: [],
      filled: [{ item: "github-token", error: null }],
    },
  });
  await bring().click();
  await page.getByRole("button", { name: "Open workspace" }).click();
  await expect.element(page.getByText("GitHub sign-in brought in.")).toBeVisible();
  await expect
    .element(page.getByText(/GitHub was brought in after LibraOS Engine opened it/))
    .toBeVisible();
  await expect.element(page.getByText(/Set GitHub under Credentials/)).not.toBeInTheDocument();
  await expect.element(page.getByText(/gh repo clone example\/app/)).toBeVisible();
});

it("says nothing more after an open that checked the repository out", async () => {
  await using _screen = await setup(READ, [], "example/app");
  fake.run.mockResolvedValue({
    _tag: "Success",
    value: { kind: "workspace", workspace: OPENED, toSet: [toSet("model_sign_in")] },
  });
  await page.getByRole("button", { name: "Open workspace" }).click();
  await expect.element(page.getByText(/Opening dev/)).not.toBeInTheDocument();
  await expect.element(page.getByText("model_sign_in is still to set.")).toBeVisible();
  await expect.element(page.getByText(/isn’t checked out/)).not.toBeInTheDocument();
});

it("asks only for GitHub's sign-in after a Wake, whose kept disk may hold the checkout", async () => {
  await using _screen = await setup(READ, [{ ...OPENED, state: "saved" }]);
  // Engine names GitHub still to set, but says nothing of a checkout the disk kept.
  fake.run.mockResolvedValue({
    _tag: "Success",
    value: {
      kind: "workspace",
      workspace: OPENED,
      toSet: [toSet("github", "gh inside has no GitHub sign-in."), toSet("model_sign_in")],
    },
  });
  fake.listRefreshed.mockImplementation(() => fake.list([OPENED]));
  await page.getByRole("button", { name: "Wake", exact: true }).click();
  expect(sent()).toEqual([{ name: "dev", action: "wake" }]);
  const signIn = page.getByText("gh inside has no GitHub sign-in.");
  await expect.element(signIn).toBeVisible();
  await expect.element(page.getByText(/isn’t checked out/)).not.toBeInTheDocument();
  await expect.element(page.getByText(/gh repo clone/)).not.toBeInTheDocument();

  // Another credential leaves it; setting GitHub inside answers it.
  await page.getByRole("button", { name: "dev", exact: true }).click();
  await page.getByRole("button", { name: "Set dev git identity" }).click();
  await expect.element(signIn).toBeVisible();
  await page.getByRole("button", { name: "Set dev GitHub" }).click();
  await expect.element(signIn).not.toBeInTheDocument();
  await expect.element(page.getByText("model_sign_in is still to set.")).toBeVisible();
});

it("keeps open's clone step after GitHub is set, since the checkout still has to be made", async () => {
  await using _screen = await setup(READ, [], "example/app");
  fake.run.mockResolvedValue({
    _tag: "Success",
    value: { kind: "workspace", workspace: OPENED, toSet: [toSet("github")] },
  });
  fake.listRefreshed.mockImplementation(() => fake.list([OPENED]));
  await page.getByRole("button", { name: "Open workspace" }).click();
  await expect.element(page.getByText(/example\/app isn’t checked out in dev yet/)).toBeVisible();
  await page.getByRole("button", { name: "dev", exact: true }).click();
  await page.getByRole("button", { name: "Set dev GitHub" }).click();
  await expect.element(page.getByText(/gh repo clone example\/app/)).toBeVisible();
});

const ELSEWHERE: AgentdWorkspace = {
  name: "ui1",
  state: "running",
  repo: null,
  problem: "opened from another computer or Engine root; its SSH key is not here",
  spentToday: null,
  spentMonth: null,
  limitPerDay: null,
  limitPerMonth: null,
  limitReached: null,
  pricePerHour: null,
  currency: "USD",
  localKey: false,
};

it("says once, in its own words, that a workspace was opened elsewhere", async () => {
  await using _screen = await setup(READ, [
    ELSEWHERE,
    { ...ELSEWHERE, name: "here", state: "saved", localKey: true, problem: "Disk full." },
  ]);
  await expect
    .element(
      page.getByText(
        "Opened from another computer or another LibraOS Engine. Manage it from there.",
      ),
    )
    .toBeVisible();
  await expect.element(page.getByText(/its SSH key is not here/)).not.toBeInTheDocument();
  // A workspace of this computer still shows Engine's problem.
  await expect.element(page.getByText("Disk full.")).toBeVisible();
});

it("reads the list again on its own, so a change made elsewhere shows", async () => {
  using _timers = fakeTimers();
  await using _screen = await setup(READ, [ELSEWHERE]);
  expect(fake.listRefreshed).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(fake.listRefreshed).toHaveBeenCalledTimes(1);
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

const DIGEST = "0123456789abcdef".repeat(4);
const OTHER_DIGEST = "fedcba9876543210".repeat(4);
// Engine's disclosure, shown as Engine wrote it.
const ENGINE_TEXT = [
  "Turn on agent access to workspace docs (id wsp-0123456789abcdef01234567, record 0a1b2c3d4e5f), you@example.com's.",
  "What becomes readable: an agent's exec runs commands inside this workspace as you.",
  "Who can turn it off: you@example.com, at any time.",
].join("\n\n");
const disclosed = (text: string, sha256: string) => ({
  _tag: "Success",
  value: { kind: "disclosure", text, sha256 },
});
const engineText = () => page.getByRole("alertdialog").getByText(/^Turn on agent access/);

it("shows Engine's own text and turns AI sessions on with its digest, no terminal", async () => {
  await using _screen = await setup(READ, [{ ...SAVED, agentAccess: false }]);
  fake.disclosureRun.mockResolvedValue(disclosed(ENGINE_TEXT, DIGEST));
  answer({ kind: "set", agentAccess: true });
  await page.getByRole("button", { name: "docs", exact: true }).click();
  await aiSwitch().click();
  const ask = page.getByRole("alertdialog");
  await expect.element(ask.getByText(/asks you to read this/)).toBeVisible();
  await expect.element(engineText()).toBeVisible();
  expect(engineText().element().textContent).toBe(ENGINE_TEXT);
  await expect.element(ask.getByText(/run commands inside it/)).not.toBeInTheDocument();
  expect(fake.disclosureRun.mock.calls.map(([{ input }]) => input)).toEqual([{ name: "docs" }]);
  expect(accessSent()).toEqual([]);
  await ask.getByRole("button", { name: "Allow", exact: true }).click();
  expect(accessSent()).toEqual([{ name: "docs", on: true, confirm: DIGEST }]);
  await expect.element(aiSwitch()).toBeChecked();
  await expect.element(details().getByRole("alert")).not.toBeInTheDocument();
});

it("shows Engine's new text when it changed, and turns nothing on until Allow is clicked again", async () => {
  await using _screen = await setup(READ, [{ ...SAVED, agentAccess: false }]);
  const newer = ENGINE_TEXT.replace("record 0a1b2c3d4e5f", "record 9f8e7d6c5b4a");
  fake.disclosureRun
    .mockResolvedValueOnce(disclosed(ENGINE_TEXT, DIGEST))
    .mockResolvedValueOnce(disclosed(newer, OTHER_DIGEST));
  answer({
    kind: "error",
    error: { code: "disclosure_mismatch", message: "agent access was not changed" },
  });
  await page.getByRole("button", { name: "docs", exact: true }).click();
  await aiSwitch().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Allow", exact: true }).click();
  await expect.element(page.getByText(/text changed since you read it/)).toBeVisible();
  expect(engineText().element().textContent).toBe(newer);
  expect(accessSent()).toEqual([{ name: "docs", on: true, confirm: DIGEST }]);
  // Behind the open question the switch is out of the accessibility tree, but still off.
  await expect
    .element(page.getByRole("switch", { name: "Allow AI sessions", includeHidden: true }))
    .not.toBeChecked();
  answer({ kind: "set", agentAccess: true });
  await page.getByRole("alertdialog").getByRole("button", { name: "Allow", exact: true }).click();
  expect(accessSent()).toEqual([
    { name: "docs", on: true, confirm: DIGEST },
    { name: "docs", on: true, confirm: OTHER_DIGEST },
  ]);
  await expect.element(aiSwitch()).toBeChecked();
});

it("keeps AI sessions off when the person cancels Engine's text", async () => {
  await using _screen = await setup(READ, [{ ...SAVED, agentAccess: false }]);
  fake.disclosureRun.mockResolvedValue(disclosed(ENGINE_TEXT, DIGEST));
  await page.getByRole("button", { name: "docs", exact: true }).click();
  await aiSwitch().click();
  await expect.element(engineText()).toBeVisible();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  expect(accessSent()).toEqual([]);
  await expect.element(aiSwitch()).not.toBeChecked();
});

it("says why when Engine won't give its text, and asks nothing", async () => {
  await using _screen = await setup(READ, [{ ...SAVED, agentAccess: false }]);
  fake.disclosureRun.mockResolvedValue({
    _tag: "Success",
    value: { kind: "error", error: { code: "not_workspace_person", message: "not yours" } },
  });
  await page.getByRole("button", { name: "docs", exact: true }).click();
  await aiSwitch().click();
  await expect
    .element(details().getByText("Only the person who opened this workspace can change that."))
    .toBeVisible();
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  expect(accessSent()).toEqual([]);
});

it("lists the workspaces first and asks for a new one's details only when one is wanted", async () => {
  await using _screen = await setup(READ, [OPENED]);
  await expect.element(page.getByRole("status").filter({ hasText: "Running" })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Open workspace" }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "New cloud workspace" }).click();
  await page.getByLabelText("New workspace").fill("second");
  await page.getByRole("button", { name: "Open workspace" }).click();
  expect(sent()).toEqual([{ name: "second", action: "open", limit: { per: "day", usd: 20 } }]);
});

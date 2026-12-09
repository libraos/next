import {
  EnvironmentId,
  type AgentdWorkspace,
  type AgentdWorkspaceActionInput,
  type AgentdWorkspaceDefaults,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import type { ReactNode } from "react";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { fakeTimers, render } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";

const fake = vi.hoisted(() => ({
  defaults: { state: "unsupported" } as AgentdWorkspaceDefaults,
  run: vi.fn(),
  keyRun: vi.fn(),
  refreshed: vi.fn(),
  listRefreshed: vi.fn(),
  workspaces: [] as AgentdWorkspace[],
  // The GitHub repository of the project the page opened over.
  project: null as string | null,
}));

vi.mock("~/lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    agentdEnvironment: {
      workspaceAction: { permissionAtom: () => allowed },
      workspaceGatewayKey: { key: true },
    },
    useAgentdWorkspaces: () => ({
      data: { state: "listed", workspaces: fake.workspaces },
      error: null,
      refresh: fake.listRefreshed,
    }),
    useAgentdWorkspaceDefaults: () => ({ data: fake.defaults, refresh: fake.refreshed }),
    useAgentdCloudSetup: (cwd: string | null) => ({
      data: cwd === null ? null : { project: fake.project },
    }),
  };
});
vi.mock("./taskPlan", () => ({ useTaskDirectory: () => ({ cwd: "/repo" }) }));
// A running card's Terminal, dash and Credentials, down to the update its credentials report.
vi.mock("./AgentdWorkspaceAccess", () => {
  const WorkspaceDetails = (props: { name: string; children: ReactNode }) => (
    <section aria-label={`Details of ${props.name}`}>{props.children}</section>
  );
  return {
    WorkspaceError: (props: { error: { message: string } }) => (
      <p role="alert">{props.error.message}</p>
    ),
    WorkspaceDetails,
    DetailRow: (props: { title: ReactNode; note: ReactNode; children: ReactNode }) => (
      <div>
        {props.title} {props.note} {props.children}
      </div>
    ),
    // Credentials sit in the details, as in the real one.
    AgentdWorkspaceAccess: (props: {
      name: string;
      open?: boolean;
      details?: ReactNode;
      onCredentialUpdated?: (item: "git-identity" | "github-token" | "model-key") => void;
    }) =>
      props.open ? (
        <WorkspaceDetails name={props.name}>
          <button type="button" onClick={() => props.onCredentialUpdated?.("git-identity")}>
            Set {props.name} git identity
          </button>
          <button type="button" onClick={() => props.onCredentialUpdated?.("github-token")}>
            Set {props.name} GitHub
          </button>
          {props.details}
        </WorkspaceDetails>
      ) : null,
  };
});
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: (command: { key?: boolean }) => (command.key ? fake.keyRun : fake.run),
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
  {
    workspaces = [],
    project = null,
  }: { workspaces?: AgentdWorkspace[]; project?: string | null } = {},
) {
  fake.defaults = defaults;
  fake.workspaces = workspaces;
  fake.project = project;
  fake.listRefreshed.mockReset();
  fake.run.mockReset().mockResolvedValue({
    _tag: "Success",
    value: { kind: "error", error: { code: "failed", message: "stand-in" } },
  });
  fake.refreshed.mockReset();
  fake.keyRun.mockReset().mockResolvedValue({ _tag: "Success", value: { kind: "done" } });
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

it("checks out the project's repository, or the one typed, in the old-Engine form too", async () => {
  await using _screen = await setup({ state: "unsupported" }, { project: "example/app" });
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

it("sends the repository beside the spending limit, and none when left empty", async () => {
  await using _screen = await setup(READ, { project: "example/app" });
  await page.getByRole("button", { name: "Open workspace" }).click();
  await page.getByLabelText("Repository to check out (optional)").fill("");
  await page.getByLabelText("New workspace").fill("second");
  await page.getByRole("button", { name: "Open workspace" }).click();
  expect(sent()).toEqual([
    { name: "dev", action: "open", limit: { per: "day", usd: 20 }, repo: "example/app" },
    { name: "second", action: "open", limit: { per: "day", usd: 20 } },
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

it("says when open skipped the repository's checkout for want of a GitHub sign-in, and how to finish it", async () => {
  await using _screen = await setup(READ, { project: "example/app" });
  fake.run.mockResolvedValue({
    _tag: "Success",
    value: { kind: "workspace", workspace: OPENED, toSet: ["github", "model_sign_in"] },
  });
  await page.getByRole("button", { name: "Open workspace" }).click();
  await expect.element(page.getByText(/example\/app isn’t checked out in dev yet/)).toBeVisible();
  await expect
    .element(
      page.getByText(
        "test -d src/app || gh repo clone example/app src/app && libraos-engine workspace setup --repo src/app",
      ),
    )
    .toBeVisible();
});

it("says nothing more after an open that checked the repository out", async () => {
  await using _screen = await setup(READ, { project: "example/app" });
  fake.run.mockResolvedValue({
    _tag: "Success",
    value: { kind: "workspace", workspace: OPENED, toSet: ["model_sign_in"] },
  });
  await page.getByRole("button", { name: "Open workspace" }).click();
  await expect.element(page.getByText(/Opening dev/)).not.toBeInTheDocument();
  await expect.element(page.getByText(/isn’t checked out/)).not.toBeInTheDocument();
});

it("asks only for GitHub's sign-in after a Wake, whose kept disk may hold the checkout", async () => {
  await using _screen = await setup(READ, { workspaces: [{ ...OPENED, state: "saved" }] });
  // Engine names GitHub still to set, but says nothing of a checkout the disk kept.
  fake.run.mockResolvedValue({
    _tag: "Success",
    value: { kind: "workspace", workspace: OPENED, toSet: ["github"] },
  });
  fake.workspaces = [OPENED];
  await page.getByRole("button", { name: "Wake", exact: true }).click();
  expect(sent()).toEqual([{ name: "dev", action: "wake" }]);
  await expect.element(page.getByText(/GitHub isn’t signed in inside dev/)).toBeVisible();
  await expect.element(page.getByText(/isn’t checked out/)).not.toBeInTheDocument();
  await expect.element(page.getByText(/gh repo clone/)).not.toBeInTheDocument();

  // Another credential leaves it; setting GitHub inside answers it.
  await page.getByRole("button", { name: "dev", exact: true }).click();
  await page.getByRole("button", { name: "Set dev git identity" }).click();
  await expect.element(page.getByText(/GitHub isn’t signed in inside dev/)).toBeVisible();
  await page.getByRole("button", { name: "Set dev GitHub" }).click();
  await expect.element(page.getByText(/GitHub isn’t signed in inside dev/)).not.toBeInTheDocument();
});

it("keeps open's clone step after GitHub is set, since the checkout still has to be made", async () => {
  await using _screen = await setup(READ, { project: "example/app" });
  fake.run.mockResolvedValue({
    _tag: "Success",
    value: { kind: "workspace", workspace: OPENED, toSet: ["github"] },
  });
  fake.workspaces = [OPENED];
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
  await using _screen = await setup(READ, {
    workspaces: [
      ELSEWHERE,
      { ...ELSEWHERE, name: "here", state: "saved", localKey: true, problem: "Disk full." },
    ],
  });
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
  await using _screen = await setup(READ, { workspaces: [ELSEWHERE] });
  expect(fake.listRefreshed).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(fake.listRefreshed).toHaveBeenCalledTimes(1);
});

it("keeps Wake on a saved workspace's card and Remove behind its name and the question", async () => {
  await using _screen = await setup(READ, {
    workspaces: [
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
    ],
  });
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

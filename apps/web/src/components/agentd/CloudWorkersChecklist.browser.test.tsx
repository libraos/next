import "~/index.css";

import type { AgentdCloudSetup } from "@t3tools/contracts/agentd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { CloudWorkersChecklist } from "./CloudWorkersChecklist";

const state = vi.hoisted(() => ({
  signedIn: { connected: true, account: { email: "person@example.com", workspace: "Example" } },
  gateway: null as unknown,
  accountSignIn: vi.fn(),
  signInStart: vi.fn(),
  signInWait: vi.fn(),
  github: {
    data: null as unknown,
    error: null as unknown,
    refresh: () => {},
  },
}));

vi.mock("~/lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    agentdEnvironment: {
      cloudConfigure: { permissionAtom: () => allowed },
      setCloudModelSource: { permissionAtom: () => allowed },
    },
    useAgentdCommands: () => ({ setCloudModelSource: vi.fn() }),
  };
});
vi.mock("~/lib/libraosGatewayState", () => ({
  useLibraosGateway: () => ({ data: state.gateway ?? state.signedIn }),
  useLibraosSignIn: () => ({ canChange: true, view: null, start: state.accountSignIn }),
  useLibraosGatewayCommands: () => ({
    canChange: true,
    signInStart: state.signInStart,
    signInWait: state.signInWait,
    signInCancel: vi.fn(),
  }),
  openLibraosSignInPage: () => {},
}));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("./taskPlan", () => ({ useModalReturnDirectory: () => null }));
vi.mock("./CloudGitHubAccess", () => ({
  useCloudGitHubAccess: () => state.github,
  CloudGitHubAccess: () => <p>Checking GitHub access…</p>,
  CloudGitHubRefusal: () => null,
  ConnectCloudGitHub: () => <button type="button">Connect GitHub</button>,
}));

const environmentId = EnvironmentId.make("environment-checklist");
const JOB_API = "https://cloud-api.libraos.com";

const FRESH: AgentdCloudSetup = {
  supported: true,
  canConfigure: true,
  setupUrl: JOB_API,
  routing: true,
  modelSource: "console",
  project: null,
  balanceUsd: 10,
  balanceText: null,
  defaultBudget: null,
  problem: null,
};
// The Job API answered 401 for the installed key: Engine's balance read says so.
const REJECTED: AgentdCloudSetup = {
  ...FRESH,
  balanceUsd: null,
  problem: "setup",
  keyRejected: true,
};

const STEPS = [
  "Sign in to LibraOS",
  "Connect GitHub and install the App on the repository",
  "Choose the model source for cloud tasks",
] as const;
// Step 1's key form has a list of its own: a step is the item its title heads.
const step = (index: 0 | 1 | 2) => page.getByRole("listitem").filter({ hasText: STEPS[index] });
const stepDone = (index: 0 | 1 | 2) =>
  step(index).element().querySelector(":scope > p > svg") !== null;

it("shows a rejected key as not signed in, and Replace key installs a new one", async () => {
  state.signInStart.mockReset().mockResolvedValue(
    AsyncResult.success({
      purpose: "cloud",
      userCode: "ABCD-EFGH",
      verificationUri: "https://console.example.com/device",
      verificationUriComplete: "https://console.example.com/device?code=ABCD-EFGH",
      expiresAt: Date.now() + 600_000,
    }),
  );
  state.signInWait.mockReset().mockResolvedValue(AsyncResult.success({}));
  const onChanged = vi.fn();
  await using screen = await render(
    <CloudWorkersChecklist environmentId={environmentId} setup={REJECTED} onChanged={onChanged} />,
  );

  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent(
      "LibraOS rejected this machine’s Cloud Workers key, so tasks can’t run in the cloud. Replace it with a new key.",
    );
  expect(stepDone(0)).toBe(false);
  // Step 2 says what is missing, never nothing.
  await expect
    .element(step(1).getByText("Connect GitHub once this machine’s Cloud Workers key is replaced."))
    .toBeVisible();
  expect(stepDone(2)).toBe(false);
  await expect.element(page.getByRole("button", { name: "Hide" })).toBeVisible();

  await page.getByRole("button", { name: "Replace key" }).click();
  expect(state.signInStart).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { purpose: "cloud" },
  });
  await vi.waitFor(() => expect(onChanged).toHaveBeenCalledOnce());

  // Engine reads the new key: the checklist is the same as after a first sign-in.
  await screen.rerender(
    <CloudWorkersChecklist environmentId={environmentId} setup={FRESH} onChanged={onChanged} />,
  );
  await expect.element(page.getByRole("button", { name: "Done" })).toBeVisible();
  expect(stepDone(0)).toBe(true);
  expect(stepDone(2)).toBe(true);
  await expect.element(page.getByText(/rejected/)).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Replace key" })).not.toBeInTheDocument();
  await expect.element(page.getByRole("combobox", { name: /Model source/ })).toBeVisible();
});

it("a key that was never installed still asks to turn Cloud Workers on", async () => {
  await using _screen = await render(
    <CloudWorkersChecklist
      environmentId={environmentId}
      setup={{ ...FRESH, balanceUsd: null, problem: "setup" }}
      onChanged={() => {}}
    />,
  );
  await expect.element(page.getByRole("button", { name: "Turn on Cloud Workers" })).toBeVisible();
  await expect.element(page.getByText(/rejected/)).not.toBeInTheDocument();
  await expect.element(step(1).getByText("Connect GitHub after signing in.")).toBeVisible();
});

it("says why the GitHub step can't be checked instead of leaving it empty", async () => {
  const onChanged = vi.fn();
  await using screen = await render(
    <CloudWorkersChecklist
      environmentId={environmentId}
      setup={{ ...FRESH, setupUrl: null }}
      onChanged={onChanged}
    />,
  );
  await expect
    .element(
      step(1).getByText(
        "LibraOS Engine didn’t say which Cloud Workers service it uses, so the GitHub connection can’t be checked.",
      ),
    )
    .toBeVisible();
  await step(1).getByRole("button", { name: "Retry" }).click();
  expect(onChanged).toHaveBeenCalledOnce();

  await screen.rerender(
    <CloudWorkersChecklist
      environmentId={environmentId}
      setup={{ ...FRESH, setupUrl: "https://jobs.example.com" }}
      onChanged={onChanged}
    />,
  );
  await expect
    .element(
      step(1).getByText(
        "These Cloud Workers use https://jobs.example.com. Whoever runs it gives it access to your GitHub repositories.",
      ),
    )
    .toBeVisible();
});

it("signed out of LibraOS, says Cloud Workers need the account and offers Sign in beside the key", async () => {
  state.gateway = { connected: false, account: null };
  state.accountSignIn.mockReset();
  await using _screen = await render(
    <CloudWorkersChecklist
      environmentId={environmentId}
      setup={{ ...FRESH, balanceUsd: null, problem: "setup" }}
      onChanged={() => {}}
    />,
  );
  await expect.element(page.getByText("This needs a LibraOS account")).toBeVisible();
  await expect
    .element(page.getByText(/so they go on while this computer is off or busy/))
    .toBeVisible();
  await expect.element(page.getByText(/Your own agents work without one/)).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Turn on Cloud Workers" }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "Sign in to LibraOS" }).click();
  expect(state.accountSignIn).toHaveBeenCalledOnce();
  await expect
    .element(page.getByText("Or paste an account key you created yourself:"))
    .toBeVisible();
  state.gateway = null;
});

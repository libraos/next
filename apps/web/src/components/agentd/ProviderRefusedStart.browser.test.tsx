import "~/index.css";

import { AgentdCommandError, type AgentdWorkerProviders } from "@t3tools/contracts/agentd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";

const KEY = "sk-live-pasted-0123456789";

const fake = vi.hoisted(() => ({
  providers: null as AgentdWorkerProviders | null,
  canChange: true,
  retryStart: vi.fn(),
  workerProviderAction: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("~/lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  const denied = Atom.make(false);
  return {
    agentdEnvironment: {
      retryStart: { permissionAtom: () => allowed },
      workerProviderAction: { permissionAtom: () => (fake.canChange ? allowed : denied) },
    },
    useAgentdCommands: () => ({
      retryStart: fake.retryStart,
      workerProviderAction: fake.workerProviderAction,
    }),
    useAgentdWorkerProviders: () => ({ data: fake.providers, error: null, refresh: fake.refresh }),
  };
});

import { ProviderRefusedStart } from "./ProviderRefusedStart";
import { WorkerProviderSettings } from "./WorkerProviderSettings";

const environmentId = EnvironmentId.make("environment-providers");
const UNBOUND: AgentdWorkerProviders = {
  supported: true,
  tools: [
    {
      tool: "codex",
      origin: null,
      hasKeyFile: false,
      usable: false,
      keyProblem: null,
      requests: [],
    },
  ],
};

function setup() {
  fake.providers = UNBOUND;
  fake.canChange = true;
  fake.refresh.mockReset();
  fake.workerProviderAction.mockReset().mockImplementation(async () => {
    fake.providers = {
      supported: true,
      tools: [{ ...UNBOUND.tools[0]!, origin: "https://gw.example.com", usable: true }],
    };
    return { _tag: "Success", value: fake.providers };
  });
  fake.retryStart.mockReset().mockResolvedValue({
    _tag: "Success",
    value: { id: "hof-0e3d000002", started: true, note: null },
  });
}

it("names the missing provider, binds it in place, and starts the same task again", async () => {
  setup();
  const onResult = vi.fn();
  await using screen = await render(
    <ProviderRefusedStart
      environmentId={environmentId}
      taskId="hof-0e3d000002"
      worker="codex"
      refusal={{ tool: "codex", problem: "unbound" }}
      onResult={onResult}
    />,
    { router: "/" },
  );
  await expect
    .element(
      page.getByText(
        "This task sends Codex’s model requests through a provider, and none is bound on this computer.",
        { exact: false },
      ),
    )
    .toBeVisible();
  expect(
    screen.container.querySelector(
      `a[href="/settings/workers?machine=${environmentId}&taskMachine=true#worker-providers"]`,
    ),
  ).not.toBeNull();

  await page.getByRole("button", { name: "Bind provider" }).click();
  await expect.element(page.getByText("Always use this provider")).toBeVisible();
  await expect.element(page.getByText("Ask again if the endpoint changes")).toBeVisible();
  await expect.element(page.getByText("Revoke access")).toBeVisible();
  await page.getByLabelText("Endpoint").fill("https://gw.example.com/v1");
  const key = page.getByLabelText("Key");
  await expect.element(key).toHaveAttribute("type", "password");
  await key.fill(KEY);
  await page.getByRole("button", { name: "Save" }).click();
  expect(fake.workerProviderAction).toHaveBeenCalledWith({
    environmentId,
    input: { action: "bind", tool: "codex", url: "https://gw.example.com/v1", key: KEY },
  });
  expect(fake.refresh).toHaveBeenCalled();
  // The key is gone from the page once Engine has it.
  expect(screen.container.innerHTML).not.toContain(KEY);
  expect(JSON.stringify(localStorage)).not.toContain(KEY);
  expect(JSON.stringify(sessionStorage)).not.toContain(KEY);

  await page.getByRole("button", { name: "Start again" }).click();
  expect(fake.retryStart).toHaveBeenCalledWith({
    environmentId,
    input: { id: "hof-0e3d000002", worker: "codex", action: "queued" },
  });
  expect(onResult).toHaveBeenCalledWith({ id: "hof-0e3d000002", started: true, note: null });
});

it("shows Engine's refusal without the key, and keeps the editor open to try again", async () => {
  setup();
  fake.workerProviderAction.mockResolvedValue({
    _tag: "Failure",
    cause: Cause.fail(
      new AgentdCommandError({
        message: "Only an owner of this LibraOS Engine can change worker providers.",
        notSetUp: false,
      }),
    ),
  });
  await using screen = await render(
    <ProviderRefusedStart
      environmentId={environmentId}
      taskId={null}
      worker="codex"
      refusal={{ tool: "codex", problem: "unbound" }}
      onResult={() => {}}
      onRetry={() => {}}
    />,
    { router: "/" },
  );
  await page.getByRole("button", { name: "Bind provider" }).click();
  await page.getByLabelText("Endpoint").fill("https://gw.example.com/v1");
  await page.getByLabelText("Key").fill(KEY);
  await page.getByRole("button", { name: "Save" }).click();
  await expect
    .element(page.getByText("Only an owner of this LibraOS Engine can change worker providers."))
    .toBeVisible();
  expect(screen.container.innerHTML).not.toContain(KEY);
  await expect.element(page.getByLabelText("Key")).toHaveValue("");
});

it("offers no change to someone who can't manage this computer's Engine", async () => {
  setup();
  fake.canChange = false;
  await using _screen = await render(
    <ProviderRefusedStart
      environmentId={environmentId}
      taskId="hof-0e3d000002"
      worker="codex"
      refusal={{ tool: "codex", problem: "key" }}
      onResult={() => {}}
    />,
    { router: "/" },
  );
  await expect
    .element(
      page.getByText("Codex’s provider is bound, but its key can’t be used.", { exact: false }),
    )
    .toBeVisible();
  await page.getByRole("button", { name: "Bind provider" }).click();
  await expect.element(page.getByRole("button", { name: "Save" })).toBeDisabled();
});

it("Settings approves the request as shown, turns it down, or revokes, never showing a key file", async () => {
  setup();
  const request = {
    approval: "apr-7",
    url: "https://gw.example.com/v1",
    origin: "https://gw.example.com",
    keyFile: "/home/ada/.keys/codex-gateway",
    requester: "ada",
  };
  fake.providers = {
    supported: true,
    tools: [
      {
        ...UNBOUND.tools[0]!,
        origin: "https://old.example.com",
        hasKeyFile: true,
        usable: true,
        requests: [request],
      },
    ],
  };
  fake.workerProviderAction.mockReset().mockResolvedValue({
    _tag: "Success",
    value: fake.providers,
  });
  await using screen = await render(<WorkerProviderSettings environmentId={environmentId} />, {
    router: "/",
  });
  await expect
    .element(
      page.getByText("Workers send model requests to https://old.example.com.", { exact: false }),
    )
    .toBeVisible();

  const choose = async (choice: string) => {
    await page.getByRole("button", { name: "Review" }).click();
    await expect
      .element(
        page.getByText("ada asks to send Codex workers’ model requests to https://gw.example.com."),
      )
      .toBeVisible();
    await page.getByText(choice).click();
    await page.getByRole("button", { name: "Save" }).click();
  };

  await choose("Always use this provider");
  expect(fake.workerProviderAction).toHaveBeenLastCalledWith({
    environmentId,
    input: {
      action: "approve",
      id: "apr-7",
      tool: "codex",
      url: "https://gw.example.com/v1",
      shownKeyFile: "/home/ada/.keys/codex-gateway",
    },
  });
  await choose("Ask again if the endpoint changes");
  expect(fake.workerProviderAction).toHaveBeenLastCalledWith({
    environmentId,
    input: { action: "cancel", id: "apr-7" },
  });
  await choose("Revoke access");
  expect(fake.workerProviderAction).toHaveBeenLastCalledWith({
    environmentId,
    input: { action: "revoke", tool: "codex" },
  });
  expect(fake.refresh).toHaveBeenCalledTimes(3);
  expect(screen.container.innerHTML).not.toContain("/home/ada/.keys");
  expect(screen.container.innerHTML).not.toContain("/v1");
});

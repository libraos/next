import type {
  AgentdWorkspaceCredential,
  AgentdWorkspaceCredentialInput,
} from "@t3tools/contracts/agentd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { act, render } from "../../../test/render";

const fake = vi.hoisted(() => ({
  answer: (_input: AgentdWorkspaceCredentialInput): AgentdWorkspaceCredential => ({
    kind: "state",
    state: "ready",
    reason: null,
    here: null,
  }),
  run: vi.fn(),
}));

vi.mock("~/lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return { agentdEnvironment: { workspaceCredential: { permissionAtom: () => allowed } } };
});
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => fake.run }));

import { AgentdWorkspaceCredentials } from "./AgentdWorkspaceCredentials";
import { setGitHubSignIn } from "./workspaceGitHub";

const here = EnvironmentId.make("env-here");
const HERE = { gitName: "Ana Example", gitEmail: "ana@example.com", githubAccount: "ana-example" };

/** Engine's answers per item and action; a set or clear is followed by a check. */
function setup(answer: (input: AgentdWorkspaceCredentialInput) => AgentdWorkspaceCredential) {
  fake.answer = answer;
  fake.run.mockReset().mockImplementation(async ({ input }) => ({
    _tag: "Success",
    value: fake.answer(input),
  }));
}

const inputs = () =>
  fake.run.mock.calls.map(([{ input }]) => input as AgentdWorkspaceCredentialInput);

const state = (
  value: Extract<AgentdWorkspaceCredential, { kind: "state" }>["state"],
  here: typeof HERE | null = null,
): AgentdWorkspaceCredential => ({ kind: "state", state: value, reason: null, here });

it("checks each item on opening and prefills this computer's git identity", async () => {
  setup(({ item }) =>
    item === "git-identity"
      ? state("not_set", HERE)
      : state(item === "model-key" ? "not_signed_in" : "ready", HERE),
  );
  await using _screen = await render(
    <AgentdWorkspaceCredentials environmentId={here} name="dev" />,
  );
  await expect.element(page.getByText("Not set")).toBeVisible();
  await expect.element(page.getByText("Not signed in")).toBeVisible();
  expect(
    inputs()
      .map(({ item, action }) => `${item}:${action}`)
      .toSorted(),
  ).toEqual(["git-identity:check", "github-token:check", "model-key:check"]);
  await expect.element(page.getByLabelText("Name")).toHaveValue("Ana Example");
  await expect.element(page.getByLabelText("Email")).toHaveValue("ana@example.com");
});

it("saves the git identity as two lines, then checks it", async () => {
  let saved = false;
  setup(({ item, action }) => {
    if (item !== "git-identity") return state("ready");
    if (action === "set") {
      saved = true;
      return state("set");
    }
    return state(saved ? "ready" : "not_set", HERE);
  });
  await using _screen = await render(
    <AgentdWorkspaceCredentials environmentId={here} name="dev" />,
  );
  await expect.element(page.getByText("Not set")).toBeVisible();
  await page.getByLabelText("Name").fill("Ana E.");
  await page.getByRole("button", { name: "Set identity" }).click();
  await expect.element(page.getByText("Not set")).not.toBeInTheDocument();
  expect(inputs()).toContainEqual({
    name: "dev",
    item: "git-identity",
    action: "set",
    value: "Ana E.\nana@example.com",
  });
  expect(inputs().at(-1)).toEqual({ name: "dev", item: "git-identity", action: "check" });
});

it("offers to copy this computer's GitHub sign-in only when it has one, naming the account", async () => {
  setup(({ item }) => (item === "github-token" ? state("not_signed_in", HERE) : state("ready")));
  await using _screen = await render(
    <AgentdWorkspaceCredentials environmentId={here} name="dev" />,
  );
  await page
    .getByRole("button", { name: "Use this computer’s GitHub sign-in (ana-example)" })
    .click();
  expect(inputs()).toContainEqual({ name: "dev", item: "github-token", action: "copy" });
});

it("offers GitHub's own sign-in, except beside the access LibraOS Console gives (core#2180)", async () => {
  let source: "console" | "person" = "person";
  setup(({ item }) =>
    item === "github-token"
      ? { kind: "state", state: "ready", reason: null, source, here: null }
      : state("ready"),
  );
  const signIn = page.getByRole("button", { name: /^Sign in/ });
  {
    await using _screen = await render(
      <AgentdWorkspaceCredentials environmentId={here} name="dev" />,
    );
    await expect.element(page.getByText("Set by you")).toBeVisible();
    await expect.element(signIn).toHaveTextContent("Sign in as another account");
    await expect.element(page.getByText(/gh auth login/)).not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: /Use this computer’s GitHub sign-in/ }))
      .not.toBeInTheDocument();
  }
  source = "console";
  await using _screen = await render(
    <AgentdWorkspaceCredentials environmentId={here} name="dev" />,
  );
  await expect.element(page.getByText("From LibraOS Console")).toBeVisible();
  await expect.element(signIn).not.toBeInTheDocument();
});

it("asks what is set inside again once a GitHub sign-in is done, and says whose it is (core#2180)", async () => {
  let signedIn = false;
  setup(({ item }) => state(item === "github-token" && !signedIn ? "not_signed_in" : "ready"));
  await using _screen = await render(
    <AgentdWorkspaceCredentials environmentId={here} name="signed" />,
  );
  await expect.element(page.getByText("Not signed in")).toBeVisible();
  signedIn = true;
  await act(() => setGitHubSignIn(here, "signed", { kind: "signedIn", login: "ana-example" }));
  await expect.element(page.getByText("Signed in to GitHub as ana-example")).toBeVisible();
  await expect.element(page.getByText("Not signed in")).not.toBeInTheDocument();
  // Cleared, it no longer says so.
  signedIn = false;
  await page.getByRole("button", { name: "Clear" }).last().click();
  await expect.element(page.getByText(/Signed in to GitHub as/)).not.toBeInTheDocument();
});

it("reports an item copied in once its check answers, and not after a check alone", async () => {
  let copied = false;
  setup(({ item, action }) => {
    if (item !== "github-token") return state("ready");
    if (action === "copy") {
      copied = true;
      return state("set");
    }
    return state(copied ? "ready" : "not_signed_in", HERE);
  });
  const updated = vi.fn();
  await using _screen = await render(
    <AgentdWorkspaceCredentials environmentId={here} name="dev" onUpdated={updated} />,
  );
  await expect.element(page.getByText("Not signed in")).toBeVisible();
  await page.getByRole("button", { name: "Check" }).nth(1).click();
  expect(updated).not.toHaveBeenCalled();
  await page
    .getByRole("button", { name: "Use this computer’s GitHub sign-in (ana-example)" })
    .click();
  await expect.element(page.getByText("Not signed in")).not.toBeInTheDocument();
  expect(inputs().at(-1)).toEqual({ name: "dev", item: "github-token", action: "check" });
  expect(updated).toHaveBeenCalledExactlyOnceWith("github-token", "copy");
});

it("sends the model key once and empties the field", async () => {
  setup(() => state("ready"));
  await using _screen = await render(
    <AgentdWorkspaceCredentials environmentId={here} name="dev" />,
  );
  await page.getByRole("button", { name: "Use my own key" }).click();
  await page.getByLabelText("Model API key").fill("sk-example-key");
  await page.getByRole("button", { name: "Set key" }).click();
  expect(inputs()).toContainEqual({
    name: "dev",
    item: "model-key",
    action: "set",
    value: "sk-example-key",
  });
  await expect.element(page.getByLabelText("Model API key")).toHaveValue("");
});

const from = (
  source: "workspace_key" | "person" | "sign_in" | "console",
): AgentdWorkspaceCredential => ({
  kind: "state",
  state: "ready",
  reason: null,
  source,
  here: null,
});

it("shows where model access comes from and keeps an own key optional", async () => {
  setup(({ item }) => (item === "model-key" ? from("workspace_key") : state("ready")));
  await using _screen = await render(
    <AgentdWorkspaceCredentials environmentId={here} name="dev" />,
  );
  await expect.element(page.getByText("Through the LibraOS gateway")).toBeVisible();
  await expect.element(page.getByLabelText("Model API key")).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Use my own key" })).toBeVisible();
});

it("names each item's source: Console, you, or a sign-in inside", async () => {
  setup(({ item }) =>
    item === "git-identity"
      ? from("console")
      : item === "github-token"
        ? from("person")
        : from("sign_in"),
  );
  await using _screen = await render(
    <AgentdWorkspaceCredentials environmentId={here} name="dev" />,
  );
  await expect.element(page.getByText("From LibraOS Console")).toBeVisible();
  await expect.element(page.getByText("Set by you")).toBeVisible();
  await expect.element(page.getByText("Signed in inside")).toBeVisible();
  // A ready git identity isn't asked for again unless the person wants to change it.
  await expect.element(page.getByLabelText("Email")).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Change" }).click();
  await expect.element(page.getByLabelText("Email")).toBeVisible();
});

it("marks GitHub optional and says what it's for", async () => {
  setup(({ item }) => (item === "github-token" ? state("not_signed_in", HERE) : state("ready")));
  await using _screen = await render(
    <AgentdWorkspaceCredentials environmentId={here} name="dev" />,
  );
  await expect.element(page.getByText("Optional", { exact: true })).toBeVisible();
  await expect
    .element(page.getByText(/Needed for private repositories, pushes and pull requests\./))
    .toBeVisible();
});

it("asks for a model key straight away only when nothing gives model access", async () => {
  setup(({ item }) => (item === "model-key" ? state("not_signed_in") : state("ready")));
  await using _screen = await render(
    <AgentdWorkspaceCredentials environmentId={here} name="dev" />,
  );
  await expect.element(page.getByLabelText("Model API key")).toBeVisible();
});

it("shows Engine's refusal on the item", async () => {
  setup(({ item }) =>
    item === "model-key"
      ? {
          kind: "error",
          error: { code: "not_running", message: "The workspace is saved. Wake it first." },
        }
      : state("ready"),
  );
  await using _screen = await render(
    <AgentdWorkspaceCredentials environmentId={here} name="dev" />,
  );
  await expect.element(page.getByText("The workspace is saved. Wake it first.")).toBeVisible();
});

import {
  AgentdHostedKnowledgeError,
  type AgentdHostedKnowledgePreview,
  type AgentdHostedKnowledgeStatus,
} from "@t3tools/contracts/agentdHostedKnowledge";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  signedIn: true,
  status: null as AgentdHostedKnowledgeStatus | null,
  preview: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("../../lib/libraosGatewayState", () => ({
  useLibraosGateway: () => ({
    environmentId: "env-1",
    data: { connected: state.signedIn, refusal: null },
    error: null,
  }),
}));

vi.mock("../../lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    agentdEnvironment: { hostedKnowledgeConnect: { permissionAtom: () => allowed } },
    useHostedKnowledge: () => ({
      environmentId: "env-1",
      data: state.status,
      error: null,
      refresh: state.refresh,
    }),
    useHostedKnowledgeCommands: () => ({
      preview: state.preview,
      connect: state.connect,
      disconnect: state.disconnect,
    }),
  };
});

import { HostedKnowledgeRow } from "./HostedKnowledgeRow";

const environmentId = "env-1" as EnvironmentId;
const URL = "https://acme.libraos.app";
const plan: AgentdHostedKnowledgePreview = {
  url: URL,
  collection: "agentd-ledger",
  documents: 42,
  bytes: 2_048,
  counts: { pullRequests: 10, issues: 12, testRuns: 3, handoffs: 15, sessions: 2 },
  keyFile: "/home/me/.agentd/.secrets/cloud-key",
};
const ok = <A,>(value: A) => Promise.resolve({ _tag: "Success" as const, value });
const refused = (reason: AgentdHostedKnowledgeError["reason"], message: string) =>
  Promise.resolve({
    _tag: "Failure" as const,
    cause: Cause.fail(new AgentdHostedKnowledgeError({ reason, message })),
  });

function setup(status: AgentdHostedKnowledgeStatus, signedIn = true) {
  state.signedIn = signedIn;
  state.status = status;
  for (const fn of [state.preview, state.connect, state.disconnect, state.refresh]) fn.mockReset();
}

it("off: shows what would be uploaded and uploads only after the person confirms", async () => {
  setup({ state: "off", connected: false });
  state.preview.mockReturnValue(ok(plan));
  state.connect.mockReturnValue(ok({ uploaded: 42, failed: 0 }));
  await using screen = await render(<HostedKnowledgeRow environmentId={environmentId} />);
  await expect.element(screen.getByText(/^Off\./)).toBeVisible();

  await screen.getByRole("button", { name: "Turn on" }).click();
  expect(state.preview).not.toHaveBeenCalled();
  await page.getByRole("button", { name: "Show what will be uploaded" }).click();
  expect(state.preview).toHaveBeenCalledExactlyOnceWith({ environmentId, input: {} });
  await expect
    .element(page.getByText(/whole ledger on this computer, every repository/))
    .toBeVisible();
  await expect.element(page.getByText("42 documents, about 2.00 KB.")).toBeVisible();
  await expect.element(page.getByText(plan.keyFile)).toBeVisible();
  expect(state.connect).not.toHaveBeenCalled();

  await page.getByRole("button", { name: "Upload and turn on" }).click();
  expect(state.connect).toHaveBeenCalledExactlyOnceWith({ environmentId, input: { url: URL } });
  expect(state.refresh).toHaveBeenCalled();
});

it("asks for the workspace address only when LibraOS Engine has none", async () => {
  setup({ state: "off", connected: false });
  state.preview
    .mockReturnValueOnce(refused("needsAddress", "cloud connect needs --url"))
    .mockReturnValueOnce(ok(plan));
  await using screen = await render(<HostedKnowledgeRow environmentId={environmentId} />);
  await screen.getByRole("button", { name: "Turn on" }).click();
  await page.getByRole("button", { name: "Show what will be uploaded" }).click();

  await page.getByLabelText("Workspace address").fill(` ${URL} `);
  await page.getByRole("button", { name: "Show what will be uploaded" }).click();
  expect(state.preview).toHaveBeenLastCalledWith({ environmentId, input: { url: URL } });
  await expect.element(page.getByRole("button", { name: "Upload and turn on" })).toBeVisible();
});

it("on: shows the documents and size; Turn off keeps the copy unless delete is chosen", async () => {
  setup({
    state: "on",
    connected: true,
    url: URL,
    collection: "agentd-ledger",
    documents: 42,
    size: "1.2 MB",
  });
  state.disconnect.mockReturnValue(ok({ deleted: true }));
  await using screen = await render(<HostedKnowledgeRow environmentId={environmentId} />);
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent(`On: 42 documents, 1.2 MB${URL}`);

  await screen.getByRole("button", { name: "Turn off" }).click();
  await expect.element(page.getByText(/stays at https:\/\/acme\.libraos\.app/)).toBeVisible();
  await page.getByRole("checkbox").click();
  await page.getByRole("button", { name: "Turn off and delete" }).click();
  expect(state.disconnect).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { deleteCopy: true },
  });
  await expect
    .element(screen.getByText("Turned off. The uploaded copy was deleted."))
    .toBeVisible();
});

it("with a local Runtime configured, says so instead of offering the switch", async () => {
  setup({ state: "unavailable", connected: false, reason: "runtimeConfigured" });
  await using screen = await render(<HostedKnowledgeRow environmentId={environmentId} />);
  await expect.element(screen.getByText(/A local Runtime is configured/)).toBeVisible();
  expect(screen.getByRole("button").all()).toHaveLength(0);
});

it("a key without the scope links to Console's API keys page", async () => {
  setup({
    state: "unavailable",
    connected: true,
    url: URL,
    reason: "missingScope",
    scope: "knowledge",
  });
  await using screen = await render(<HostedKnowledgeRow environmentId={environmentId} />);
  await expect
    .element(screen.getByRole("link", { name: "Console's API keys page" }))
    .toHaveAttribute("href", "https://console.libraos.com/api-keys");
  await expect.element(screen.getByRole("button", { name: "Turn off" })).toBeVisible();
});

it("the EULA not accepted shows the command that accepts it", async () => {
  setup({ state: "unavailable", connected: false, reason: "eulaNotAccepted" });
  await using screen = await render(<HostedKnowledgeRow environmentId={environmentId} />);
  await expect.element(screen.getByText("libraos-engine init")).toBeVisible();
  expect(screen.getByRole("button").all()).toHaveLength(0);
});

it("signed out of LibraOS: hidden while off, shown while on so it can be turned off", async () => {
  setup({ state: "off", connected: false }, false);
  await using screen = await render(<HostedKnowledgeRow environmentId={environmentId} />);
  expect(screen.getByText("Hosted knowledge base").all()).toHaveLength(0);

  setup({ state: "on", connected: true, url: URL, documents: 1, size: "4 KB" }, false);
  await screen.rerender(<HostedKnowledgeRow environmentId={environmentId} />);
  await expect.element(screen.getByRole("button", { name: "Turn off" })).toBeVisible();
});

import * as AsyncResult from "effect/reactivity/AsyncResult";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { CustomGatewaySummary } from "@t3tools/contracts/customGateway";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { CustomGatewayForm } from "./CustomGatewayForm";

const { add, list } = vi.hoisted(() => ({
  add: vi.fn(),
  list: vi.fn(() => ({
    data: null as { gateways: CustomGatewaySummary[] } | null,
    dataUpdatedAt: 0,
  })),
}));
vi.mock("../../lib/customGatewayState", () => ({
  useCustomGateways: list,
  useCustomGatewayCommands: () => ({ canChange: true, add }),
}));

it.for([
  { format: "openai", agent: "Claude Code", hasKey: true },
  { format: "openai", agent: "Claude Code", hasKey: false },
  { format: "anthropic", agent: "Codex", hasKey: true },
] as const)(
  "offers to add $agent to the same $format gateway (stored key: $hasKey)",
  async ({ format, agent, hasKey }) => {
    const gateway: CustomGatewaySummary = {
      id: "work",
      name: "Work",
      url: "https://gateway.example.com/v1",
      format,
      hasKey,
      modelCount: 1,
      models: ["model"],
      hiddenModels: [],
      mediaModels: [],
      agents: format === "openai" ? ["codex", "opencode", "pi"] : ["claude", "opencode"],
    };
    list.mockReset();
    add
      .mockReset()
      .mockResolvedValueOnce(AsyncResult.success({ kind: "added", gateway }))
      .mockResolvedValueOnce(
        AsyncResult.success({
          kind: "added",
          gateway: {
            ...gateway,
            format: "both",
            hasKey: true,
            agents: ["claude", "codex", "opencode", "pi"],
          },
        }),
      );
    const environmentId = EnvironmentId.make("test");
    await using screen = await render(<CustomGatewayForm environmentId={environmentId} />);
    await screen.getByLabelText("Endpoint URL").fill(gateway.url);
    if (format === "anthropic")
      await screen.getByRole("radio", { name: "Anthropic", exact: true }).click();
    if (hasKey)
      await screen
        .getByLabelText(format === "anthropic" ? "Key" : "Key (optional)", { exact: true })
        .fill("original-key");
    await screen.getByRole("button", { name: "Add gateway" }).click();

    await expect
      .element(screen.getByText(`The built-in ${agent} still uses its own sign-in.`))
      .toBeVisible();
    const action = screen.getByRole("button", { name: `Also use Work for ${agent}` });
    if (!hasKey) {
      await expect.element(action).toBeDisabled();
      await screen.getByLabelText("Gateway key").fill("upgrade-key");
    }
    await action.click();
    expect(add).toHaveBeenLastCalledWith({
      environmentId,
      input: { extendId: gateway.id, ...(hasKey ? {} : { key: "upgrade-key" }) },
    });
    await expect.element(action).not.toBeInTheDocument();
    await expect
      .element(screen.getByText("Work is used by Claude Code, Codex, opencode, Pi."))
      .toBeVisible();
  },
);

it("adds both formats with one URL and key", async () => {
  const gateway: CustomGatewaySummary = {
    id: "work",
    name: "Work",
    url: "https://gateway.example.com",
    format: "both",
    hasKey: true,
    modelCount: 1,
    models: ["model"],
    hiddenModels: [],
    mediaModels: [],
    agents: ["claude", "codex", "opencode", "pi", "antigravity"],
  };
  list.mockReset();
  add.mockReset().mockResolvedValueOnce(AsyncResult.success({ kind: "added", gateway }));
  const environmentId = EnvironmentId.make("test");
  await using screen = await render(<CustomGatewayForm environmentId={environmentId} />);
  await screen.getByLabelText("Endpoint URL").fill(gateway.url);
  // One format alone serves no Gemini, so Antigravity is off until Both.
  for (const format of ["OpenAI", "Anthropic"]) {
    await screen.getByRole("radio", { name: format, exact: true }).click();
    await expect.element(screen.getByRole("checkbox", { name: "Antigravity" })).toBeDisabled();
    await expect.element(screen.getByRole("checkbox", { name: "Antigravity" })).not.toBeChecked();
  }
  await screen.getByRole("radio", { name: "Both", exact: true }).click();
  await expect.element(screen.getByRole("checkbox", { name: "Claude Code" })).toBeChecked();
  await expect.element(screen.getByRole("checkbox", { name: "Codex" })).toBeChecked();
  await expect.element(screen.getByRole("checkbox", { name: "Antigravity" })).toBeChecked();
  await screen.getByLabelText("Key", { exact: true }).fill("original-key");
  await screen.getByRole("button", { name: "Add gateway" }).click();
  expect(add).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { url: gateway.url, format: "both", key: "original-key", agents: gateway.agents },
  });
  await expect
    .element(screen.getByText("Work is used by Claude Code, Codex, opencode, Pi, Antigravity."))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: /Also use/ })).not.toBeInTheDocument();
});

it("leaves Antigravity out of a gateway in both formats when it is unchecked", async () => {
  const gateway: CustomGatewaySummary = {
    id: "work",
    name: "Work",
    url: "https://gateway.example.com",
    format: "both",
    hasKey: true,
    modelCount: 1,
    models: ["model"],
    hiddenModels: [],
    mediaModels: [],
    agents: ["claude", "codex", "opencode", "pi"],
  };
  list.mockReset();
  add.mockReset().mockResolvedValueOnce(AsyncResult.success({ kind: "added", gateway }));
  const environmentId = EnvironmentId.make("test");
  await using screen = await render(<CustomGatewayForm environmentId={environmentId} />);
  await screen.getByLabelText("Endpoint URL").fill(gateway.url);
  await screen.getByRole("radio", { name: "Both", exact: true }).click();
  await screen.getByRole("checkbox", { name: "Antigravity" }).click();
  await screen.getByLabelText("Key", { exact: true }).fill("original-key");
  await screen.getByRole("button", { name: "Add gateway" }).click();
  expect(add).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { url: gateway.url, format: "both", key: "original-key", agents: gateway.agents },
  });
});

it("clears an extension prompt when the saved gateway is removed", async () => {
  const gateway: CustomGatewaySummary = {
    id: "work",
    name: "Work",
    url: "https://gateway.example.com",
    format: "openai",
    hasKey: true,
    modelCount: 1,
    models: ["model"],
    hiddenModels: [],
    mediaModels: [],
    agents: ["codex"],
  };
  list.mockReset().mockReturnValue({ data: { gateways: [] }, dataUpdatedAt: 1 });
  add.mockReset().mockResolvedValueOnce(AsyncResult.success({ kind: "added", gateway }));
  const environmentId = EnvironmentId.make("test");
  await using screen = await render(<CustomGatewayForm environmentId={environmentId} />);
  await screen.getByLabelText("Endpoint URL").fill(gateway.url);
  await screen.getByRole("button", { name: "Add gateway" }).click();
  const action = screen.getByRole("button", { name: "Also use Work for Claude Code" });
  await expect.element(action).toBeVisible();

  list.mockReturnValue({ data: { gateways: [gateway] }, dataUpdatedAt: 2 });
  await screen.rerender(<CustomGatewayForm environmentId={environmentId} />);
  await expect.element(action).toBeVisible();

  list.mockReturnValue({ data: { gateways: [] }, dataUpdatedAt: 3 });
  await screen.rerender(<CustomGatewayForm environmentId={environmentId} />);
  await expect.element(action).not.toBeInTheDocument();
});

it.for([
  {
    preset: {
      name: "Anthropic",
      url: "https://api.anthropic.com/v1",
      format: "anthropic",
      keyRequired: true,
      urlEditable: false,
    },
    agents: ["claude", "opencode"],
    key: "sk-ant-key",
  },
  {
    preset: {
      name: "Ollama",
      url: "http://localhost:11434/v1",
      format: "openai",
      keyRequired: false,
      urlEditable: true,
    },
    agents: ["codex", "opencode", "pi"],
    key: null,
  },
] as const)("adds $preset.name with its own URL and format", async ({ preset, agents, key }) => {
  list.mockReset();
  add
    .mockReset()
    .mockResolvedValueOnce(AsyncResult.success({ kind: "modelsProblem", message: "" }));
  const environmentId = EnvironmentId.make("test");
  await using screen = await render(
    <CustomGatewayForm environmentId={environmentId} preset={preset} />,
  );
  await expect.element(screen.getByRole("radio")).not.toBeInTheDocument();
  if (preset.urlEditable) {
    await expect.element(screen.getByLabelText("Endpoint URL")).toHaveValue(preset.url);
  } else {
    await expect.element(screen.getByLabelText("Endpoint URL")).not.toBeInTheDocument();
  }
  if (key === null) {
    await expect.element(screen.getByLabelText("Key (optional)", { exact: true })).toBeVisible();
  } else {
    await expect.element(screen.getByRole("button", { name: "Add gateway" })).toBeDisabled();
    await screen.getByLabelText("Key", { exact: true }).fill(key);
  }
  await screen.getByRole("button", { name: "Add gateway" }).click();
  expect(add).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: {
      url: preset.url,
      format: preset.format,
      agents,
      ...(key === null ? {} : { key }),
      name: preset.name,
    },
  });
});

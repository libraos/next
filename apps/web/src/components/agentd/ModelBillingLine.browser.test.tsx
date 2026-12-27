import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { LIBRAOS_GATEWAY_INSTANCE_IDS } from "@t3tools/contracts/libraosGateway";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { expect, it, vi } from "vite-plus/test";

import "../../index.css";
import { render } from "../../../test/render";

const libraos = vi.hoisted(() => ({
  current: { plan: false as boolean | null, keyFromSignIn: true as boolean | null },
}));
vi.mock("./useLibraosLimitAccount", () => ({
  useLibraosSignInFacts: () => libraos.current,
}));

import { ModelBillingLine, useModelBilling } from "./ModelBillingLine";

const environmentId = "env-1" as EnvironmentId;

function Line({ provider }: { readonly provider: Pick<ServerProvider, "instanceId" | "auth"> }) {
  return (
    <ModelBillingLine billing={useModelBilling(environmentId, provider)} provider={provider} />
  );
}

/**
 * The auth each agent reports is read from the session's own process, not set by this app: Claude
 * Code's initialize answer (`apiKeySource`, `subscriptionType`, `ANTHROPIC_BASE_URL`) with the same
 * env its turns get, and Codex's app-server `account/read`, the process its turns run in. The picker's
 * line has to name that source, and there is no per-agent switch to say otherwise.
 */
it.each([
  {
    session: "Claude Code signed in to Claude Max",
    instanceId: "claudeAgent",
    auth: { status: "authenticated", type: "max", label: "Claude Max Subscription" },
    line: "Billed to Claude Max subscription",
  },
  {
    // The session drops a Gateway key the host exports, so it runs on the person's own login.
    session: "Claude Code started from a shell that exports a LibraOS Gateway key",
    instanceId: "claudeAgent",
    auth: { status: "authenticated", type: "pro", label: "Claude Pro Subscription" },
    line: "Billed to Claude Pro subscription",
  },
  {
    session: "Claude Code with the person's own ANTHROPIC_API_KEY",
    instanceId: "claudeAgent",
    auth: { status: "authenticated", type: "apiKey", label: "Claude API Key" },
    line: "Billed per token (Claude API Key)",
  },
  {
    session: "Claude Code sent to the LibraOS Gateway by its own settings",
    instanceId: "claudeAgent",
    auth: {
      status: "authenticated",
      type: "customEndpoint",
      label: "Custom API endpoint",
      endpoint: "https://api.libraos.com",
    },
    line: "Billed to the LibraOS account that owns this key",
  },
  {
    session: "Claude Code · LibraOS on a signed-in account without a plan",
    instanceId: LIBRAOS_GATEWAY_INSTANCE_IDS.claude,
    auth: { status: "authenticated" },
    line: "Billed per token from LibraOS credits",
  },
  {
    session: "Codex signed in with ChatGPT Plus",
    instanceId: "codex",
    auth: { status: "authenticated", type: "chatgpt", label: "ChatGPT Plus Subscription" },
    line: "Billed to ChatGPT Plus subscription",
  },
  {
    session: "Codex signed in with ChatGPT, plan not known",
    instanceId: "codex",
    auth: { status: "authenticated", type: "chatgpt" },
    line: "Billed to your subscription",
  },
  {
    session: "Codex with an OpenAI API key",
    instanceId: "codex",
    auth: { status: "authenticated", type: "apiKey", label: "OpenAI API Key" },
    line: "Billed per token (OpenAI API Key)",
  },
  {
    session: "Codex · LibraOS on a signed-in account without a plan",
    instanceId: LIBRAOS_GATEWAY_INSTANCE_IDS.codex,
    auth: { status: "authenticated" },
    line: "Billed per token from LibraOS credits",
  },
  {
    session: "Codex on Amazon Bedrock, whose billing the app cannot see",
    instanceId: "codex",
    auth: { status: "authenticated", type: "amazonBedrock", label: "Amazon Bedrock" },
    line: null,
  },
] as const)("names the source a session really bills: $session", async (example) => {
  await using screen = await render(
    <Line
      provider={{ instanceId: ProviderInstanceId.make(example.instanceId), auth: example.auth }}
    />,
  );
  const line = screen.container.querySelector("[data-model-billing-line]");
  expect(line?.textContent ?? null).toBe(example.line);
  expect(screen.container.querySelectorAll("button, input, [role=switch]")).toHaveLength(0);
});

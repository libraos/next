import { createMemoryHistory } from "@tanstack/react-router";
import { TurnItemId } from "@t3tools/contracts/baseSchemas";
import type {
  LibraosGatewayOwnerCredits,
  LibraosPlanOverageInput,
} from "@t3tools/contracts/libraosGateway";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily; importing it here keeps its first transform out of the timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { libraosGatewayQueries } from "~/lib/libraosGatewayState";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

// The socket is the only fake layer.
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

const LIBRAOS_CLAUDE = ProviderInstanceId.make("libraosClaude");
const MODEL = "anthropic/claude-sonnet-5-5";
const AT = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
// Claude Code's failed turn at the Gateway's 429 plan_limit_reached: the type is dropped, the
// Gateway's words kept (ClaudeAdapterV2), and the class is usage_limit like any 429.
const REFUSAL =
  'API Error: 429 Your plan\'s usage limit is reached until 9 Dec 2099 08:05 UTC. To keep going on your credits after a plan limit, turn on "Use credits after the plan limit" on the Plans page of the Console.';

const credits = (overage: boolean): LibraosGatewayOwnerCredits => ({
  availableUsd: 44.48,
  heldUsd: 0,
  enforced: true,
  amountsUsd: [10, 20],
  creditsUrl: "https://console.libraos.com/credits",
  plan: { name: "Plus", overage },
  route: null,
});

/** A thread whose only turn failed at a limit. */
function stoppedThread(
  name: string,
  instanceId: ProviderInstanceId,
  failure: {
    readonly message: string;
    readonly code: string;
    readonly resetAt: string | null;
    readonly class?: "permission_error";
  },
) {
  const history = threadWithHistory(name, 1, { instanceId, model: MODEL });
  const run = { ...history.runs[0]!, status: "failed" as const };
  const refused: OrchestrationV2TurnItem = {
    id: TurnItemId.make(`${name}-error`),
    threadId: history.id,
    runId: run.id,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 2,
    status: "failed",
    title: null,
    startedAt: AT,
    completedAt: AT,
    updatedAt: AT,
    type: "error",
    failure: { class: "usage_limit", retryable: true, ...failure },
  };
  const items = [...history.items.filter((item) => item.type !== "assistant_message"), refused];
  return { thread: { ...history, runs: [run], items }, run };
}

const connected = () =>
  answerRpc(WS_METHODS.libraosGatewayStatus, () =>
    Effect.succeed({
      connected: true,
      models: [{ id: MODEL }],
      agentd: null,
      account: null,
      signIn: null,
      notice: null,
    }),
  );

const threadRouter = (threadId: string) =>
  getRouter(createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${threadId}`] }));

async function openApp(router: ReturnType<typeof getRouter>) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await router.load();
  // AppRoot brings its own router.
  return render(<AppRoot router={router} />, { router: false });
}

it("an owner whose Claude Code turn stopped at the plan's limit turns on credits from the chat and the run resumes", async () => {
  const { thread, run } = stoppedThread("gateway-plan-limit", LIBRAOS_CLAUDE, {
    message: REFUSAL,
    code: "api_error_429",
    resetAt: null,
  });
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    providers: [
      CODEX_PROVIDER,
      {
        ...CLAUDE_PROVIDER,
        instanceId: LIBRAOS_CLAUDE,
        models: [{ slug: MODEL, name: "Claude Sonnet 5.5", isCustom: true, capabilities: null }],
      },
    ],
  });
  let overage = false;
  const overageCalls: LibraosPlanOverageInput[] = [];
  using _status = connected();
  using _credits = answerRpc(WS_METHODS.libraosGatewayCredits, () =>
    Effect.sync(() => credits(overage)),
  );
  using _overage = answerRpc(
    WS_METHODS.libraosGatewaySetPlanOverage,
    (input: LibraosPlanOverageInput) =>
      Effect.sync(() => {
        overageCalls.push(input);
        overage = input.on;
        return { planOverage: input.on };
      }),
  );
  await using _app = await openApp(threadRouter(thread.id));

  await expect.element(page.getByText(/^Your Plus limit is reached until /)).toBeVisible();
  // The Gateway's own banner, not the generic usage-limit notice in its place.
  expect(page.getByText("Usage limit reached").query()).toBeNull();
  await page.getByRole("button", { name: "Use credits to keep going" }).click();
  await expect
    .element(page.getByText(/^Charge use past your plan’s limit to your credits \(\$44\.48/))
    .toBeVisible();
  expect(dispatchedCommands().filter((command) => command.type !== "thread.visit")).toEqual([]);

  await page.getByRole("button", { name: "Turn on" }).click();
  await expect.element(page.getByText("Credits after the plan limit are on.")).toBeVisible();
  expect(overageCalls).toEqual([{ on: true }]);
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ manualContinuationOfRunId: run.id }),
    ),
  );
});

it("an ended LibraOS sign-in says to sign in again and does it from the chat; the person's own agent keeps its text", async () => {
  const refused = (requestId: string) =>
    `unexpected status 401 Unauthorized: This API key is not valid. It may have been revoked or rotated., url: http://127.0.0.1:4100/v1/responses, request id: ${requestId}`;
  const failure = { code: "unauthorized", resetAt: null, class: "permission_error" } as const;
  const libraos = ProviderInstanceId.make("libraosCodex");
  const ended = stoppedThread("sign-in-ended", libraos, {
    ...failure,
    message: refused("req-libraos-1"),
  });
  const own = stoppedThread("own-key-refused", ProviderInstanceId.make(CODEX_PROVIDER.instanceId), {
    ...failure,
    message: refused("req-own-2"),
  });
  using _environment = installFakeEnvironment([ended.thread, own.thread], {
    providers: [CODEX_PROVIDER, { ...CODEX_PROVIDER, instanceId: libraos }],
  });
  using _status = connected();
  const started = vi.fn();
  using _start = answerRpc(WS_METHODS.libraosGatewaySignInStart, () =>
    Effect.sync(() => {
      started();
      return {
        purpose: "connect" as const,
        userCode: "ABCD-EFGH",
        verificationUri: "https://console.libraos.com/device",
        verificationUriComplete: "https://console.libraos.com/device?code=ABCD-EFGH",
        expiresAt: 4_070_908_800_000,
      };
    }),
  );
  const approved = Promise.withResolvers<void>();
  using _wait = answerRpc(WS_METHODS.libraosGatewaySignInWait, () =>
    Effect.promise(() => approved.promise).pipe(
      Effect.as({
        connected: true,
        models: [{ id: MODEL }],
        agentd: null,
        account: null,
        signIn: null,
        notice: null,
      }),
    ),
  );
  using _open = vi.spyOn(window, "open").mockReturnValue(null);
  const router = threadRouter(ended.thread.id);
  await using _app = await openApp(router);

  // Once in the banner, which signs in, and once at the turn that failed.
  const words = page.getByTestId("libraos-sign-in-ended");
  await expect.poll(() => words.all().length).toBe(2);
  for (const place of words.all()) {
    // The whole text: the agent's raw words wait behind "Show full error".
    await expect
      .element(place)
      .toHaveTextContent(
        "Your LibraOS sign-in has ended.Sign in again, then send your message once more.Request ID: req-libraos-1Show full error",
      );
  }
  await words.first().getByRole("button", { name: "Show full error" }).click();
  await expect.element(page.getByText(refused("req-libraos-1"), { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Sign in to LibraOS" }).click();
  await expect.element(page.getByText("ABCD-EFGH")).toBeVisible();
  expect(started).toHaveBeenCalledOnce();
  approved.resolve();
  await expect.poll(() => words.all().length).toBe(1);

  await router.navigate({ to: `/${ENVIRONMENT_ID}/${own.thread.id}` });
  await expect.element(page.getByText(refused("req-own-2")).first()).toBeVisible();
  expect(words.all()).toHaveLength(0);
});

it("in a workspace on the company gateway, says the gateway's hold once, reads the plan again, and names the plan as what pays", async () => {
  const held =
    "Your team's plan's usage limit is reached until 9 Dec 2099 08:05 UTC. Ask the team's owner if you need to keep going sooner.";
  const instanceId = ProviderInstanceId.make("gw-workspace-claude");
  const { thread } = stoppedThread("company-gateway-held", instanceId, {
    message: held,
    code: "usage_held",
    resetAt: "2099-12-09T08:05:00.000Z",
  });
  const url = "https://gateway.example.com";
  const other = threadWithHistory("company-gateway-other", 1, { instanceId, model: MODEL });
  using _environment = installFakeEnvironment([thread, other], {
    providers: [
      CODEX_PROVIDER,
      {
        ...CLAUDE_PROVIDER,
        instanceId,
        displayName: "Claude Code · Workspace",
        models: [{ slug: MODEL, name: "Claude Sonnet 5.5", isCustom: true, capabilities: null }],
      },
    ],
    settings: {
      customGateways: [{ id: "workspace", name: "Workspace", url, format: "both" }],
      providerInstances: {
        [instanceId]: {
          driver: "claudeAgent",
          enabled: true,
          displayName: "Claude Code · Workspace",
          config: { customModels: [{ slug: MODEL, name: "Claude Sonnet 5.5" }] },
        },
      },
    },
  });
  let reads = 0;
  using _status = connected();
  using _credits = answerRpc(WS_METHODS.libraosGatewayCredits, () =>
    Effect.sync((): LibraosGatewayOwnerCredits => {
      reads += 1;
      const gateway = {
        url,
        message: "On your company gateway.",
        usageCounted: true,
        setUp: "here",
      } as const;
      return { ...credits(false), plan: { name: "Enterprise", overage: false }, gateway };
    }),
  );
  const router = threadRouter(other.id);
  await using _app = await openApp(router);
  // An earlier case's balance can still be fresh here.
  const balance = libraosGatewayQueries.credits(ENVIRONMENT_ID);
  appAtomRegistry.refresh(balance);
  await vi.waitFor(() =>
    expect(appAtomRegistry.get(balance)).toMatchObject({
      waiting: false,
      value: { plan: { name: "Enterprise" } },
    }),
  );
  const before = reads;

  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: thread.id },
  });
  await expect.element(page.getByText("Usage limit reached")).toBeVisible();
  await expect.element(page.getByText(held)).toBeVisible();
  expect(page.getByText(held).all()).toHaveLength(1);
  expect(page.getByText(/Reset time unavailable/).query()).toBeNull();
  await vi.waitFor(() => expect(reads).toBe(before + 1));

  await userEvent.click(
    document.querySelector<HTMLElement>('[data-chat-provider-model-picker="true"]')!,
  );
  await vi.waitFor(() =>
    expect(document.querySelector('[data-model-billing="plan"]')).not.toBeNull(),
  );
  expect(reads).toBe(before + 1);
});

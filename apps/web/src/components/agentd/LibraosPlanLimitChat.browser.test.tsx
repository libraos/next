import { createMemoryHistory } from "@tanstack/react-router";
import {
  ProviderInstanceId,
  TurnItemId,
  WS_METHODS,
  type LibraosGatewayCredits,
  type LibraosPlanOverageInput,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily; importing it here keeps its first transform out of the timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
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

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

const LIBRAOS_CLAUDE = ProviderInstanceId.make("libraosClaude");
const MODEL = "anthropic/claude-sonnet-5-5";
const AT = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
// Claude Code's failed turn at the Gateway's 429 plan_limit_reached: the type is dropped, the
// Gateway's words kept (ClaudeAdapterV2), and the class is usage_limit like any 429.
const REFUSAL =
  'API Error: 429 Your plan\'s usage limit is reached until 9 Dec 2099 08:05 UTC. To keep going on your credits after a plan limit, turn on "Use credits after the plan limit" on the Plans page of the Console.';

const credits = (overage: boolean): LibraosGatewayCredits => ({
  availableUsd: 44.48,
  heldUsd: 0,
  enforced: true,
  amountsUsd: [10, 20],
  creditsUrl: "https://console.libraos.com/credits",
  plan: { name: "Plus", overage },
  route: null,
});

it("an owner whose Claude Code turn stopped at the plan's limit turns on credits from the chat and the run resumes", async () => {
  const history = threadWithHistory("gateway-plan-limit", 1, {
    instanceId: LIBRAOS_CLAUDE,
    model: MODEL,
  });
  const run = { ...history.runs[0]!, status: "failed" as const };
  const refused: OrchestrationV2TurnItem = {
    id: TurnItemId.make("gateway-plan-limit-error"),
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
    failure: {
      class: "usage_limit",
      message: REFUSAL,
      code: "api_error_429",
      retryable: true,
      resetAt: null,
    },
  };
  const thread = {
    ...history,
    runs: [run],
    items: [...history.items.filter((item) => item.type !== "assistant_message"), refused],
  };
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
  using _status = answerRpc(WS_METHODS.libraosGatewayStatus, () =>
    Effect.succeed({
      connected: true,
      models: [{ id: MODEL }],
      agentd: null,
      account: null,
      signIn: null,
      notice: null,
    }),
  );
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
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });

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

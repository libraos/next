import * as AsyncResult from "effect/reactivity/AsyncResult";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { BEDROCK_CLAUDE_INSTANCE_ID, BedrockForm } from "./BedrockForm";

const { persist } = vi.hoisted(() => ({ persist: vi.fn() }));
vi.mock("../../hooks/useSettings", () => ({
  usePersistEnvironmentProviderInstanceMutation: () => persist,
}));

it("adds Claude Code on Bedrock with the region and a key kept as a secret", async () => {
  persist.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  await using screen = await render(<BedrockForm environmentId={EnvironmentId.make("test")} />);
  const region = screen.getByLabelText("AWS region");
  await region.fill("not a region");
  await expect
    .element(screen.getByRole("button", { name: "Add Claude Code · Bedrock" }))
    .toBeDisabled();
  await region.fill("eu-west-1");
  await screen.getByLabelText("Bedrock API key (optional)").fill("bedrock-key");
  await screen.getByRole("button", { name: "Add Claude Code · Bedrock" }).click();

  expect(persist).toHaveBeenCalledExactlyOnceWith({
    operation: "upsert",
    instanceId: BEDROCK_CLAUDE_INSTANCE_ID,
    instance: {
      driver: "claudeAgent",
      displayName: "Claude Code · Bedrock",
      enabled: true,
      environment: [
        { name: "CLAUDE_CODE_USE_BEDROCK", value: "1", sensitive: false },
        { name: "AWS_REGION", value: "eu-west-1", sensitive: false },
        { name: "AWS_BEARER_TOKEN_BEDROCK", value: "bedrock-key", sensitive: true },
      ],
    },
  });
  await expect
    .element(
      screen.getByText(
        "Claude Code · Bedrock is in the model picker. Change or remove it in Providers.",
      ),
    )
    .toBeVisible();
});

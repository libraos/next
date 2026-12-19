import { describe, expect, it } from "@effect/vitest";

import { withAgentNotAllowedFailure } from "./agentNotAllowedFailure.ts";

const said =
  "On the Enterprise plan, Claude models run in Claude Code, GPT models in Codex, and Gemini models in Antigravity.";

describe("withAgentNotAllowedFailure", () => {
  it("makes the 403 a refusal with Console's words, never a usage limit or a retry", () => {
    const codex = {
      class: "usage_limit" as const,
      message: `unexpected status 403 Forbidden: ${JSON.stringify({ error: { type: "agent_not_allowed", message: said } })}`,
      code: "responseStreamConnectionFailed",
      retryable: true,
      resetAt: "2026-12-19T00:00:00.000Z",
    };
    expect(withAgentNotAllowedFailure("libraosCodex", codex)).toEqual({
      class: "permission_error",
      message: `${said} Start a new thread in the matching agent.`,
      code: "agent_not_allowed",
      retryable: false,
      resetAt: null,
    });
  });

  it("makes Antigravity · LibraOS's refusal the same, as agy words it", () => {
    // AntigravityTurnOutcome's failure for agy's "Error 0, Message: …, Status: ," step.
    const antigravity = {
      class: "provider_error" as const,
      message: said,
      code: null,
      retryable: false,
    };
    expect(withAgentNotAllowedFailure("libraosAntigravity", antigravity)).toEqual({
      class: "permission_error",
      message: `${said} Start a new thread in the matching agent.`,
      code: "agent_not_allowed",
      retryable: false,
      resetAt: null,
    });
    // The user's own Antigravity, signed in with Google, is not a LibraOS agent.
    expect(withAgentNotAllowedFailure("antigravity", antigravity)).toBe(antigravity);
  });

  it("leaves other failures, and other agents' turns, as they are", () => {
    const failure = {
      class: "provider_error" as const,
      message: "API Error: 403 Forbidden",
      code: "api_error_403",
      retryable: null,
    };
    expect(withAgentNotAllowedFailure("libraosClaude", failure)).toBe(failure);
    const elsewhere = { ...failure, message: said };
    expect(withAgentNotAllowedFailure("claudeAgent", elsewhere)).toBe(elsewhere);
  });
});

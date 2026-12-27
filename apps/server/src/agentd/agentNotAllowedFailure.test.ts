import { describe, expect, it } from "@effect/vitest";

import { libraosCreditsRefusal } from "@t3tools/contracts/libraosGateway";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { threadErrorSummary } from "@t3tools/shared/orchestrationV2ThreadError";

import {
  withAgentNotAllowedFailure,
  withAgentNotAllowedSession,
} from "./agentNotAllowedFailure.ts";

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

describe("model_use_on_gateway", () => {
  const cloud =
    "Your team's Enterprise plan's model use is on your company gateway: https://gateway.example.com.";
  const body = JSON.stringify({ error: { type: "model_use_on_gateway", message: cloud } });

  it.each([
    // Codex keeps the status and the body.
    ["libraosCodex", `unexpected status 403 Forbidden: ${body}`],
    // Claude Code keeps the API error and the body.
    ["libraosClaude", `API Error: 403 ${body}`],
    // An agent that keeps only Cloud's words.
    ["libraosOpencode", cloud],
    // A Custom endpoint or an agent's own key can be a LibraOS key too.
    ["gw-company-codex", `unexpected status 403 Forbidden: ${body}`],
  ] as const)(
    "%s fails for good with Cloud's message: no retry, reset, credits or limit",
    (instanceId, raw) => {
      const failure = withAgentNotAllowedFailure(instanceId, {
        class: "usage_limit",
        message: raw,
        code: "responseStreamConnectionFailed",
        retryable: true,
        resetAt: "2026-12-22T00:00:00.000Z",
      });
      expect(failure).toEqual({
        class: "permission_error",
        message: cloud,
        code: "model_use_on_gateway",
        retryable: false,
        resetAt: null,
      });
      expect(libraosCreditsRefusal(instanceId, raw)).toBeNull();
      const session = withAgentNotAllowedSession({
        providerInstanceId: ProviderInstanceId.make(instanceId),
        lastError: raw,
      });
      const summary = threadErrorSummary(failure, session.lastError);
      expect([summary.lastErrorCode, summary.lastErrorClass, summary.lastError]).toEqual([
        "model_use_on_gateway",
        "permission_error",
        cloud,
      ]);
    },
  );
});

describe("usage_held", () => {
  const held =
    "Your team's plan's usage limit is reached until 9 Dec 2026 08:05 UTC. Ask the team's owner if you need to keep going sooner.";

  it.each([
    ["gw-workspace-claude", `API Error: Request rejected (429) · ${held}`, null],
    ["gw-workspace-codex", `You’ve hit your usage limit. ${held}, or try again at 9:05 AM.`, null],
    ["gw-workspace-pi", `429: ${JSON.stringify({ type: "usage_held", message: held })}`, null],
    ["gw-workspace-opencode", held, "2026-12-09T09:00:00.000Z"],
  ] as const)(
    "%s stops at the plan's limit with the gateway's message and the reset it names",
    (instanceId, raw, resetAt) => {
      const failure = withAgentNotAllowedFailure(instanceId, {
        class: "provider_error",
        message: raw,
        code: "api_error_429",
        retryable: true,
        resetAt,
      });
      expect(failure).toEqual({
        class: "usage_limit",
        message: held,
        code: "usage_held",
        retryable: true,
        resetAt: "2026-12-09T08:05:00.000Z",
      });
      const session = withAgentNotAllowedSession({
        providerInstanceId: ProviderInstanceId.make(instanceId),
        lastError: raw,
      });
      expect(threadErrorSummary(failure, session.lastError)).toEqual({
        lastError: held,
        lastErrorCode: "usage_held",
        lastErrorClass: "usage_limit",
        usageLimitResetAt: "2026-12-09T08:05:00.000Z",
      });
    },
  );
});

describe("withAgentNotAllowedSession", () => {
  const hint = "Start a new thread in the matching agent.";

  it.each([
    ["libraosPi", `403: ${JSON.stringify({ type: "agent_not_allowed", message: said })}`],
    ["libraosOpencode", said],
  ] as const)(
    "%s keeps the code and what to do when its session and turn store the refusal",
    (instanceId, raw) => {
      const failure = withAgentNotAllowedFailure(instanceId, {
        class: "provider_error",
        message: raw,
        code: null,
        retryable: null,
      });
      const session = withAgentNotAllowedSession({
        providerInstanceId: ProviderInstanceId.make(instanceId),
        lastError: raw,
      });
      expect(session.lastError).toBe(`${said} ${hint}`);
      const summary = threadErrorSummary(failure, session.lastError);
      expect([summary.lastErrorCode, summary.lastErrorClass, summary.lastError]).toEqual([
        "agent_not_allowed",
        "permission_error",
        `${said} ${hint}`,
      ]);
    },
  );

  it("leaves other session errors, and other agents' sessions, as they are", () => {
    const session = {
      providerInstanceId: ProviderInstanceId.make("libraosPi"),
      lastError: "403: Forbidden",
    };
    expect(withAgentNotAllowedSession(session)).toBe(session);
    const elsewhere = { providerInstanceId: ProviderInstanceId.make("pi"), lastError: said };
    expect(withAgentNotAllowedSession(elsewhere)).toBe(elsewhere);
    const cleared = { ...session, lastError: null };
    expect(withAgentNotAllowedSession(cleared)).toBe(cleared);
  });
});

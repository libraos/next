# 463 — A Claude credit refusal names which account ran out

Claude Code reports every credit refusal as `billing_error` with the text "Credit balance is too low", whoever it bills, and the turn ended as "Claude gave up after repeated API errors." People on the LibraOS Gateway took it for their Claude plan and signed in again, which cannot help (#463). The failed turn now names the account from the endpoint the session sent to:

- LibraOS Gateway, its own 402 refusal: "Your LibraOS credits have run out" with the Console's Credits page, which still shows the Buy credits card (#327), plus the way back to the built-in Claude Code agent and its own login. A team member's refusal ("Your team's LibraOS credits") sends them to the team's owner instead, and a member's or plan's own limit keeps the Gateway's words.
- LibraOS Gateway, any other credit refusal: the Gateway's model provider ran out, not the person's LibraOS balance or Claude plan. The Gateway refuses a person's balance only with 402 `insufficient_credits` ("LibraOS credits have run out", libraos/cloud `internal/modelapi`); "Credit balance is too low" is Anthropic's own wording, so through the Gateway it is the Gateway's upstream account (compare #287).
- Another endpoint: its host, and that the key sent there is billed, not the Claude plan.
- Anthropic's API with `ANTHROPIC_API_KEY`: that key's Console account, or remove the key to use the Claude login.
- A Claude login: its plan's billing.

The failure is marked not retryable, and it is never classed as a usage limit, so no usage-limit recovery resumes it.

Checked against Claude Code 2.1.346 (2026-12-12, a local endpoint answering every request): a 400 with Anthropic's "Your credit balance is too low" gets one request, no `api_retry`, an assistant `billing_error` and the result "Credit balance is too low"; the Gateway's own 402 `insufficient_credits` also gets one request, but is labelled `unknown` with the result "API Error: 402 Your LibraOS credits have run out. …", which the Buy credits card matches. So neither is retried, and the #463 text could only have come from the Gateway relaying its upstream Anthropic account's refusal. Only the Gateway's logs can confirm that incident.

Ours: `apps/server/src/agentd/claudeBillingFailure.ts` (+ test).

## Upstream files changed

- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts` — Keeps a root `billing_error`'s text and gives the result that message, not retryable, ahead of the login hint and the usage limit. Paths moved to `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts` in [the December 20 sync](sync-2026-12-20.md).
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.test.ts` — A Gateway upstream credit error and the Gateway's own 402 name their account and are not retryable; the 402 as Claude Code really labels it keeps the Buy credits card. The paths were removed in [the December 20 sync](sync-2026-12-20.md).
- `docs/user/welcome-page.md` — Says which billing message is the LibraOS balance and what to do for the others.

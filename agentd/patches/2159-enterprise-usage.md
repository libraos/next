# 2159 — An Enterprise plan's use on its company gateway shows as a Team's (libraos/core#2159)

LibraOS Console can count the company gateway's use against an Enterprise plan. Its `gateway` field in `GET /v1/credits` and `GET /v1/plans` then says `usage_counted: true`, and the same answers carry the plan's windows and resets as for a Team. Next shows them wherever a Team's show, and the sentence about the gateway (core#2126) goes. Without `usage_counted` nothing changes.

At a limit, Console has the gateway refuse model calls with 429 `usage_held` and a message. The workspace's agents get it, so the server inside the workspace reads it.

What a reader of the code would not guess:

- LibraOS still refuses its own agents (`libraosClaude` and the others) to these accounts, so the picker names no plan for them. The plan pays for the agents of a workspace on the company gateway, `gw-workspace-*`: the gateway's address must be the company's and its key the sign-in's.
- What agents keep of the 429, measured with Claude Code 2.1.355 and Codex 0.179: Claude Code keeps the message and drops the code, and also says it as a reply. Codex drops both for a plain 429, and with `Retry-After` it waits that long. It stops at once, with a reset time, only for the type `usage_limit_reached`, and shows the gateway's words only from the header `x-codex-promo-message`.
- So Console's words are matched beside the code, but only in a workspace on its own gateway. Other gateways could say the same about another account.
- A plan used on a company gateway pays no Cloud Workers, so LibraOS Engine's worker minutes stay out of its bars.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosGateway.ts` (+ test) — `usageCounted`; `libraosCompanyGateway` is null with it; `libraosPlanLimitUntil`, moved from the web app.
- `packages/contracts/src/customGateway.ts` (+ test) — `usageHeldMessage`, `isWorkspaceGatewayInstanceId`.
- `apps/server/src/gateway/gatewayCredits.ts` (+ test) — reads `usage_counted`, and names the plan Enterprise from it.
- `apps/server/src/agentd/agentNotAllowedFailure.ts` (+ test), `finalGatewayRefusal.ts` — the refusal as a usage limit with its message, code and reset; no retries.
- `apps/web/src/components/agentd/libraosConsoleReading.logic.ts` (+ test), `useLibraosLimitAccount.ts` — the bars, and which gateway the plan pays.
- `apps/web/src/components/agentd/cloudGateway.logic.ts`, `LibraosCreditsThreadError.tsx`, `libraosCredits.logic.ts` (+ test) — the shared helpers.
- `apps/web/src/lib/libraosGatewayState.ts` — `useRefreshLibraosPlan`.
- `apps/web/src/components/agentd/LibraosAccountCard.browser.test.tsx`, `LibraosCredits.browser.test.tsx`, `LibraosPlanLimitChat.browser.test.tsx`.
- `docs/user/welcome-page.md`.

Upstream files changed:

- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts` (+ test) — keeps the gateway's words for the failed turn and leaves out the reply that repeats them.
- `apps/server/src/orchestration-v2/Adapters/CodexAdapter.test.ts` — the refusal among those that fail on the first try.
- `apps/web/src/components/ChatView.tsx` — passes the message to the usage limit notice, and reads the plan again when a workspace's gateway stops a run.
- `apps/web/src/components/chat/UsageLimitRecoveryBanner.tsx` — the gateway's message under "Usage limit reached".
- `apps/mobile/src/features/threads/UsageLimitRecoveryCard.tsx` (+ test), `apps/mobile-nitro/src/features/thread/UsageLimitRecoveryCard.tsx` — the same on the phones.
- `packages/client-runtime/src/providerSubProviders.ts` (+ test) — the plan route for a workspace on the company gateway.

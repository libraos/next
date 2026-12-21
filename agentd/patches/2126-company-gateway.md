# 2126 — Enterprise teams on their company gateway; no retries on a gateway's 401/403 (core#2126, core#2122 item 3)

LibraOS Cloud (libraos/cloud#938) answers an Enterprise team whose plan includes no LibraOS model use with a `gateway` field in `GET /v1/plans` and `GET /v1/credits` (`url` optional, `message` always), and refuses its LibraOS key's model calls with 403 `model_use_on_gateway` and a Cloud Worker job's hold with 402 `model_use_on_gateway` (reason `company_gateway`). The bundled Engine does not know either yet, so Next reads them itself. Without the field nothing changes.

- **Plan and credits.** The server reads `gateway` from both answers (owner and member). Settings → Account, the Usage page and the Buy credits panel show Cloud's line, the address a link, instead of the balance, plan bars, limits, resets, overage switch, Plans and Buy credits; the command palette offers neither Buy credits nor See plans; the picker names no plan or credits route for the LibraOS agents.
- **Refusals.** A turn refused `model_use_on_gateway`, from any agent (a Custom endpoint can hold a LibraOS key too), becomes Cloud's message as it came, class `permission_error`, code `model_use_on_gateway`, not retryable, no reset; never a credits or plan-limit refusal. A cloud task refused at its hold shows Cloud's message, never Engine's fix to buy credits or upgrade.
- **No retries on 401/403 (core#2122 item 3).** "Provider error after 5/5 retries" was Codex's own stream retries (`stream_max_retries`, 5), which retry any unexpected HTTP status; Claude Code retries a 401 the same way (up to 10). Both are per-provider CLI settings Next could only turn off for every error, so the adapters stop instead: a retry notice for a 401 or 403 on a gateway's agent (LibraOS Gateway or Custom endpoint), or for LibraOS's own final refusals on any agent, fails the turn at once with no retry row or count. An agent's own sign-in still retries, since its CLI refreshes the token in between. opencode, Pi and Antigravity surface no retries of their own here.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosGateway.ts` (+ test) — `LibraosCompanyGateway`, `gateway` on the credits and plans, `libraosCompanyGateway`, `libraosModelUseOnGatewayMessage`; `libraosCreditsRefusal` leaves it out.
- `apps/server/src/gateway/gatewayCredits.ts` (+ test) — reads `gateway`.
- `apps/server/src/agentd/agentNotAllowedFailure.ts` (+ test) — `model_use_on_gateway` as a final refusal beside `agent_not_allowed`.
- `apps/server/src/agentd/cloudFailure.ts` (+ test) — the job hold's refusal in Cloud's words.
- `apps/server/src/agentd/finalGatewayRefusal.ts` — which retry notices are final.
- `apps/web/src/components/agentd/LibraosCompanyGatewayLine.tsx`, `LibraosCredits.tsx` (+ test), `LibraosAccountCard.tsx` (+ test), `LibraosPlans.tsx`, `useLibraosLimitAccount.ts`, `apps/web/src/lib/libraosGatewayState.ts` (`useLibraosCredits` takes `enabled`).
- `docs/user/welcome-page.md` — what a company-gateway team sees.

Upstream files changed:

- `apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts` — a final refusal's retry notice is marked on the retry state; its watcher skips the budget wait, no running retry row is shown and the terminal carries no retry count.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts` — an `api_retry` for a final refusal forks the existing `failStalledTurn` instead of starting a retry row.
- `apps/server/src/orchestration-v2/Adapters/CodexAdapter.test.ts`, `ClaudeAdapter.test.ts` — the harness takes an instance id; the gateway cases.
- `apps/web/src/components/CommandPalette.tsx` — no Buy credits or See plans for a company-gateway team (one flag).

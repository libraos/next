# 1820 — Use credits after the plan limit, from the app (libraos/core#1820)

An owner refused at a plan's limit (`plan_limit_reached`) with "Use credits after the plan limit"
off was told to buy credits "until the plan renews", under a "Token Plan" headline. Buying would
not have helped: only the switch would. The plan-limit banner now names the plan (`plan.name`) and
the local time the refusal says the limit holds until, and offers **Use credits to keep going**,
which turns the switch on after a one-line confirmation and retries the run when it can be
resumed. At a zero balance the same action sits beside Buy credits; with the switch already on the
refusal means the credits ran out too, so Buy credits stays. Settings → Providers' LibraOS card
has the switch for an owner on a plan. Members are unchanged (ask the team's owner).

Console contract (libraos/cloud#805): `PATCH /v1/account/settings {"plan_overage": bool}` with the
connected Gateway key, as `cloud_route` is sent. 200 `{"plan_overage": bool}`; 403 `owner_only`;
409 `overage_unavailable`; 404/405 from an older Console, where the app opens `route.overageUrl`
(else the plans' manage page) instead. The balance is read again after, so `plan.overage` follows.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosGateway.ts` (+ test) — `LibraosPlanOverageInput` and `LibraosPlanOverageResult` (saved, or unsupported by an older Console); the plan-limit refusal is also found by the Gateway's words, which Claude Code and opencode keep without the type.
- `apps/server/src/gateway/gatewayCredits.ts` (+ test) — `readPlanOverageAnswer`: Console's answer and refusals in plain words.
- `apps/server/src/gateway/LibraosGateway.ts` (+ test) — `setPlanOverage`, the PATCH with the connected key.
- `apps/web/src/lib/libraosGatewayState.ts` — The command (reads the balance again after) and `useSetLibraosPlanOverage`.
- `apps/web/src/components/agentd/libraosCredits.logic.ts` (+ test) — `libraosPlanLimitUntil`, the until time in the refused turn's text.
- `apps/web/src/components/agentd/LibraosCreditsThreadError.tsx` (+ browser test) — The owner's plan-limit banner.
- `apps/web/src/components/agentd/LibraosAccountCard.tsx` (+ browser test) — The switch on the LibraOS card.
- `apps/web/src/components/agentd/LibraosPlanLimitChat.browser.test.tsx` — Through the chat route: a Claude Code turn stopped at the plan's limit gets the banner, the owner turns credits on and the run resumes. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Upstream files changed:

- `packages/contracts/src/rpc.ts` — `libraosGateway.setPlanOverage`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/clientRpcPermissions.ts` — Needs `environment:maintain`, as a checkout does: it lets the host's key spend credits. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts` — Counted under `libraosGateway`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts` — Handler. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ChatBannerLane.tsx` — Passes the refused turn's text to the credits banner, for the until time.
- `apps/web/src/components/ChatView.tsx` — A Gateway credit refusal that an agent classed as a usage limit (a 429 that keeps the Gateway's type or words, as Claude Code's and opencode's do) shows the credits banner, not the generic usage-limit notice; the failing run's instance is read before that choice. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts` (+ test) — Keeps the Gateway's words for a plan-limit 429, as for a member's limit, instead of Claude's fixed rate-limit text. Paths moved to `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts` in [the December 20 sync](sync-2026-12-20.md).
- `apps/web/src/i18n/translations/*.json` — New strings in all locales; the old plan-limit copy removed. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/welcome-page.md` — The plan-limit card and where the setting lives.

Mobile shows no LibraOS credits or banner, so nothing changes there. A plan-limit run is resumable
only where it already was (an agent's `usage_limit` failure); elsewhere the banner says to send a
message once the switch is on. Codex drops the body of a 429 (it fails with "exceeded retry limit,
last status: 429"), so its turn at the plan's limit cannot be told from the Gateway's other 429s and
keeps the generic usage-limit notice.

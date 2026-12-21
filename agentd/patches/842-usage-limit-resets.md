# 842 — Usage limit resets on the LibraOS card (libraos/cloud#842, #843)

An admin can grant a plan's account usage limit resets; using one restores the plan's 5-hour
limit, its weekly limit, or both, at once (never the month). Settings → Providers' LibraOS card
now has **Usage limit resets**: each available grant ("Full reset", "5-hour reset", "Weekly reset")
with "Expires <local date>" and **Use reset** behind a confirm, History collapsed (used, expired,
revoked with the date), and an empty state. After a use the balance (GET /v1/credits), the
resets and the Usage page's windows are read again. A team member sees "Your team has N resets. Ask the team's owner to use
one." with no button. Console's refusals (409 `used`/`expired`/`revoked`/`nothing_to_reset`/
`month_used_up`, 403 `owner_only`, 402/409 `no_plan`, 404 unknown grant) come back as codes the
app words in each language. A Console without `/v1/plan/resets` (404) shows no section, nor does
an account with no plan and no grant.

Console contract (libraos/cloud#842, "API for LibraOS Next"): `GET /v1/plan/resets` →
`{can_use, available: [{id, kind, expires_at}], history: [{id, kind, state, at}]}` and
`POST /v1/plan/resets/{id}/use`, with the connected Gateway key as `/v1/credits` takes it. The
use's answer (the windows after) is not read: the balance is read again instead.

The windows themselves are not on this card: the Usage page shows them from LibraOS Engine's
reading of the account (`agentd cloud balance`), which a use reads again too.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosGateway.ts` — `LibraosPlanResets`, `LibraosPlanResetUseInput`, `LibraosPlanResetUseResult` (used, or Console's refusal code).
- `apps/server/src/gateway/gatewayCredits.ts` (+ test) — `readPlanResetsAnswer` (404/501 mean none) and `readPlanResetUseAnswer`.
- `apps/server/src/gateway/LibraosGateway.ts` (+ test) — `planResets` and `usePlanReset` with the connected key.
- `apps/web/src/lib/libraosGatewayState.ts` — The resets query, read again with the status; the use command reads the balance, the resets and Engine's account reading again; `useLibraosPlanResets`, `useApplyLibraosPlanReset`.
- `apps/web/src/components/agentd/LibraosPlanResets.tsx` (+ browser test) — The section; the test goes through Settings → Providers: a use, the balance read again, History, and a `month_used_up` refusal.
- `apps/web/src/components/agentd/LibraosAccountCard.tsx` (+ browser test) — Shows the section while connected; member, empty and 404 cases.

Upstream files changed:

- `packages/contracts/src/rpc.ts` — `libraosGateway.planResets` and `libraosGateway.usePlanReset`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/clientRpcPermissions.ts` — Using a reset needs `environment:maintain`, as a checkout does. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/auth/RpcAuthorization.ts` — The resets read with orchestration read, like the balance. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts` — Both counted under `libraosGateway`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts` — Handlers. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json` — New strings in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/welcome-page.md` — What a reset does, where it shows, and who may use one.

Providers: a reset is the LibraOS plan's, not an agent's, so it holds the same for Claude Code,
Codex, opencode and Pi on the Gateway. Mobile shows no LibraOS credits or plans yet, so nothing
changes there.

# budget-scope — A LibraOS key without the `budget` scope

Console answers the usage reads (GET /v1/credits, /v1/plans, /v1/plan/resets, /v1/plan/members) with 403 `missing_scope` (`scope: "budget"`) for a key that lacks the scope (libraos/cloud#855). Before, Next showed Console's raw refusal or nothing, Settings → Team took the 403 for a team member's key, the key was rechecked as if revoked, and a chat turn still handed code changes to Cloud Workers because the signed-in "Run tasks on" setting read as unknown.

Now those reads fail with `LibraosGatewayError.reason: "missing_scope"` and one message; the handoff rule keeps tasks on this machine for that reason only (not signed in, or any other read failure, is unchanged); Account, Usage and Team each show the same one line saying the key can't read usage and how to fix it. Mobile reads none of these endpoints.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosGateway.ts` — `missing_scope` as a `LibraosGatewayError` reason.
- `apps/server/src/gateway/gatewayCredits.ts` (+ test) — The four usage readers name a missing `budget` scope; Team no longer reads it as not the owner.
- `apps/server/src/gateway/LibraosGateway.ts` (+ test) — Fails those reads with the reason, and does not recheck such a key as refused; `keyRevision` changes with each connect, replace or sign-out.
- `apps/server/src/agentd/cloudHandoffRule.ts` (+ test) — `missing_scope` keeps tasks here, including resumed provider threads; its 30-second cache of the signed-in setting is dropped when the key is connected, replaced or signed out (`LibraosGateway.keyRevision`).
- `packages/contracts/src/agentd.ts`, `apps/server/src/agentd/agentdCloud.ts` (+ `AgentdBridge.test.ts`) — `AgentdCloudSetup.accountRead`: Engine read the account with its key, so a withheld (null) balance is not a missing sign-in.
- `apps/web/src/lib/libraosGatewayState.ts`, `libraosGatewayState.logic.ts` (+ test) — Every usage read exposes `missingScope` and drops cached figures on that refusal. Key changes refresh the Team read too.
- `apps/web/src/components/agentd/useCloudRouting.ts`, `cloudRouting.logic.ts` (+ test), `StartTaskCloud.tsx` (+ `StartTaskDialog.browser.test.tsx`), `apps/web/src/components/chat/ThreadDetailsAgentdWorkers.tsx` — Hand to a worker starts on this machine for such a key, whatever the kept Run tasks on; choosing the cloud for one task still works. Signed in to Cloud Workers is `accountRead`, not a visible balance.
- `apps/web/src/components/agentd/useMissingUsageScopeLine.ts` — The one line.
- `apps/web/src/components/agentd/LibraosAccountCard.tsx`, `LibraosCredits.tsx`, `LibraosPlans.tsx`, `TeamSettings.tsx`, `WelcomeLibraosRow.tsx` (+ browser tests) — Show it in place of a failed balance, plan or team read; the plans panel shows it without Retry, and nothing beside a balance panel that already says it (Gateway setup).
- `apps/web/src/components/agentd/taskPlan.tsx` — Waits for the usage read before an implicit cloud start from the worker dialog or a drafted task.
- `apps/web/src/components/agentd/RunTasksOnSetting.tsx` (+ browser test) — Settings shows the effective local default while the key lacks Budget.
- `apps/web/src/components/agentd/LibraosPlanResets.tsx` (+ browser test) — Hides reset details after a Budget refusal.

Upstream files changed:

- `apps/web/src/i18n/translations/de.json` — German usage scope warning. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/en.json` — English usage scope warning. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/es.json` — Spanish usage scope warning. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/fr.json` — French usage scope warning. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ja.json` — Japanese usage scope warning. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ko.json` — Korean usage scope warning. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pl.json` — Polish usage scope warning. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pt-BR.json` — Brazilian Portuguese usage scope warning. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ru.json` — Russian usage scope warning. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/sv.json` — Swedish usage scope warning. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/zh.json` — Chinese usage scope warning. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/workers.md` — What a key without the budget scope means for where tasks run.

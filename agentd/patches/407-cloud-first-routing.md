# 407 — Cloud-first routing in Hand to a worker (libraos/cloud#680)

With a LibraOS Engine that places tasks itself (`--where`, `--push`, libraos/core#1473) and a
Console that sends a `route` block with `GET /v1/credits` (libraos/cloud#683), the account decides
where a task runs:

- Settings → Workers → Run tasks on is the account's `cloud_route` (`PATCH /v1/account/settings`):
  "Cloud Workers first (falls back to this machine)" or "This machine". A free account's choice
  says it is paid from credits; a team member's refused change shows Console's answer.
- Engine routes with its own Cloud Workers key, which can belong to another account than the
  LibraOS sign-in (or keep an earlier answer for a minute). The app reads that account's setting
  from Engine's `cloud balance` (Console's route block) and applies This machine when either
  account says so: Automatic is sent to Engine to place only while both say Cloud Workers first,
  and Settings says when Engine's account differs.
- Hand to a worker starts on Run on: Automatic. It sends a routed `new` (no `--where`, so the
  account's setting or this machine's `[cloud] route` decides, and no `--no-start`, which would
  skip routing); Engine places it and records `placement` and `route_reason`. The dialog shows the
  predicted placement and reason first (`cloudRouting.logic.ts`, Engine's steps in order). The
  budget is optional: only the default's minutes are sent unless the person typed one, so the
  cloud cap is the account's. This machine keeps today's `new --no-start` and dispatch; Cloud
  Workers keeps today's explicit `--cloud` offer, which never falls back.
- Unpushed commits: Push and run in cloud (Engine's `--push`) or Run on this machine.
  Uncommitted changes: commit them to run in the cloud, or run here. Nothing is committed for the
  person.
- A used-up allowance or missing credits shows a prompt (See plans, Buy credits, and with overage
  off a link to turn on credits after the plan limit) once per 5-hour or monthly window, keyed by
  the window's reset time and kept in client settings.
- Task rows say This machine with Engine's reason in plain words; an automatic cloud task that
  ended `budget_exceeded` offers Continue on this machine (`handoff continue ID --where local`).
- Settings → Workers shows the Cloud Workers setup steps (sign in, GitHub and the App, model
  source) while the account runs tasks in the cloud first, and keeps a model source row
  (`[cloud] model_access`). Hand to a worker links to them when Cloud Workers aren't set up.
- Explicit cloud tasks Console or the Job API refused (`plan_limit_reached`, `insufficient_credit`,
  `plan_past_due`, `account_busy`, `cloud_busy`) say why in plain words.

Fallbacks: an Engine without `--where` (probed with `handoff offer --help`) or a Console with no
`route` block (setting unknown, read as this machine) keeps the cloud checkbox and the Run tasks
on choice kept on this client, as before.

Ours (no upstream counterpart):

- `packages/contracts/src/agentd.ts` — `where`/`push` on a start, `placement`/`routeReason`/`routeWhere` on results, rows and tasks, `routing`/`modelSource`/`routeSetting` on cloud setup, model source input.
- `packages/contracts/src/libraosGateway.ts` — Console's route block on credits, `cloud_route` input.
- `packages/client-runtime/src/state/agentd.ts`, `apps/web/src/lib/agentdState.ts`, `apps/web/src/lib/libraosGatewayState.ts` — Continue, model source and Run tasks on commands.
- `apps/server/src/gateway/gatewayCredits.ts`, `LibraosGateway.ts` (+ tests) — Route block parsing and the PATCH.
- `apps/server/src/agentd/agentdCloud.ts`, `agentdCommands.ts`, `AgentdBridge.ts`, `agentdJson.ts`, `cloudFailure.ts` (+ tests) — `--where` probe, routed `new`, continue, `[cloud] model_access`, route fields, refusal reasons. A routed `new` whose local dispatch Engine refused for a held directory or issue is started again the usual way, so Release and Start anyway still answer it.
- `apps/web/src/components/agentd/` — `cloudRouting.logic.ts` (+ test), `useCloudRouting.ts`, `RunTasksOnSetting.tsx` (+ browser test), `TaskRouting.tsx`, `taskStarted.ts`, `CloudWorkersChecklist.tsx`; `StartTaskCloud.tsx`, `taskPlan.tsx`, `StartTaskDialog.tsx`, `TaskDraftCard.tsx`, `WorkersSettings.tsx`, `AgentdBackgroundTaskRow.tsx` (+ browser tests).

Upstream files:

- `packages/contracts/src/settings.ts` — `agentdAllowancePromptWindow` and `agentdCloudChecklistDone` client settings; Run tasks on's comment says when it still applies. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/rpc.ts` — `libraosGateway.setCloudRoute`, `agentd.continueTask`, `agentd.setCloudModelSource`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/clientRpcPermissions.ts` — Run tasks on and the model source need `environment:maintain`; continuing a task `orchestration:operate`, as starting one does. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts` — Span groups for the new methods. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts` — Handlers. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json` — New strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Mobile has no Hand to a worker, so nothing changes there. Not done here (libraos/core#1520): the
Engine dash, `new --where cloud`, untracked files, Codex subscription auto-placement.

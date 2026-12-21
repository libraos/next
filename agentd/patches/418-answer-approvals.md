# Answer approvals in the app

- `packages/contracts/src/rpc.ts` — add the `agentd.answerApproval` method and its RPC. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/clientRpcPermissions.ts` — guard the answer with the operate scope, as stopping and re-running a task are. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts` — route the answer to the agentd bridge. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts` — count the answer under agentd. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ThreadDetailsAgentdWorkers.tsx` — list workers waiting for approval first, with each request and Approve / Reject under the worker, approvals from other tasks below, and a count beside the heading.
- `apps/web/src/components/chat/ThreadDetailsPanel.browser.test.tsx` — answer approvals from the workers section. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json` — add the answer controls' copy. `i18n:generate` also wrote Polish keys that were missing from `pl.json` on main. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

- `docs/user/workers.md` — say that a pending approval is answered with Approve or Reject in the app.

The app never passes `--force`: agentd's own rules on who may answer (a team's self-approval, policies, command and merge-mode approvals that need the dash) refuse the click with agentd's words, shown beside the buttons. A client without the operate scope keeps the terminal commands.

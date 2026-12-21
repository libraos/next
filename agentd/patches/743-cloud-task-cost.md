# 743 What a Cloud Workers task costs

A cloud task in **Background tasks** and on the LibraOS Engine page's Workers view shows **View
cost** when Engine's job JSON names `cost_url` (the job's Console page), with the job's cap beside
it. The link opens in the system browser; an Engine without `cost_url` shows nothing new.

Before a cloud Start, the summary says **Stops at US$X** (the dollar cap Next passes; a cloud
Start always passes one) and, from `agentd cloud estimate --tool T --json`, **Usually
US$low–US$high (median US$m, from N recent jobs)**. The tool is the one Engine runs the job on: the
subscription's plan, Codex for BYOK with only an OpenAI key, else Claude Code. The estimate is read
through the server's `agentd.cloudEstimate`, once per tool while the view is open; fewer than 20
jobs, an Engine without the command, a failure or a Next server without the RPC show only the cap,
and Start never waits on it. The local estimate's line is no longer shown for a cloud Start.

An **Automatic** task Engine is predicted to send to Cloud Workers shows the same estimate, for its
worker's tool. Its cap is the budget Start sends (only minutes when the person left it blank), so
**Stops at** shows only when credits pay a dollar cap the person named: Engine lowers a plan's cap
to what the allowance has left and applies the account's own cap to a blank budget, and Next can
read neither. The summary leaves out the local default's dollars on that path.

New files: `apps/server/src/agentd/agentdCloudEstimate.ts`,
`apps/web/src/components/agentd/CloudTaskCost.tsx`.

- `apps/server/src/auth/RpcAuthorization.ts` — the estimate is a read, like the repository list. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/auth/RpcAuthorization.test.ts` — verify the estimate's read scope. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts` — attribute the estimate to AgentD. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts` — route the estimate to the Engine bridge. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/agentd.ts` — the estimate's wire shape, and `cost_url` / `costUrl` on a cloud job.
- `packages/contracts/src/rpc.ts` — register the estimate RPC. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/client-runtime/src/state/agentd.ts` — the estimate's query atom family.
- `apps/web/src/i18n/translations/*.json` — the new copy in every language. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/workers.md` — the cap and estimate before a cloud Start, and View cost.

# 172 Worker providers from Settings

A task Engine refuses because its worker tool has no usable provider binding shows why, with
**Bind provider** in place and a link to **Settings → Workers → Worker providers**; **Start again**
dispatches the same held task (or offers the same draft again when Engine refused the offer). The
three choices map to Engine's owner-only Settings actions (`provider_bind`/`provider_approve`,
`provider_cancel`, `provider_revoke`); the server runs each through a loopback `libraos-engine app`
it starts, signed in with that app's one-time link, so Engine decides who is an owner. The cookie and
a pasted key stay in memory for that one request; endpoints are shown as origins.

Ours: `apps/server/src/agentd/AgentdWorkerProviders.ts`, `apps/server/src/agentd/workerProviders.ts`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
and their test, the bridge's `workerProviders` read and refusal detection,
`apps/web/src/components/agentd/{ProviderRefusedStart,WorkerProviderSettings}.tsx`,
`workerProviders.logic.ts` and tests.

## Upstream files changed

- `packages/contracts/src/rpc.ts` — declares `agentd.workerProviders` and `agentd.workerProviderAction`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/clientRpcPermissions.ts` — the action changes Engine's configuration on this host. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts` — routes both methods to the worker providers service. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/server.ts` — adds the worker providers layer. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/auth/RpcAuthorization.ts` — reading the status is an orchestration read. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts` — counts both methods under `agentd`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.test.ts` — mocks the new service. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/integration/wireTransferBenchmark.integration.test.ts` — mocks the new service. Paths moved to `apps/server/benchmarks/wireTransferBenchmark.integration.test.ts` in [the December 20 sync](sync-2026-12-20.md).
- `docs/user/workers.md` — what a missing provider means and the three choices.

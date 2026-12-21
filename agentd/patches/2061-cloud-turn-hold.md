# 2061 — A running turn keeps a LibraOS Cloud workspace in use

Inside a LibraOS Cloud workspace, the gateway saves the workspace 30 minutes after its last gateway activity. A thread on the Next server inside, reached over the Console relay, is no gateway activity, so a long turn could be saved midway. `apps/server/src/agentd/WorkspaceTurnHolds.ts` watches the orchestrator's domain events, one place for every provider: while a thread has a run preparing, starting or running and no approval or question waiting for the person, it holds the workspace with `libraos-engine workspace hold start --ref thread:<threadId> --json`, renews it every 5 minutes and ends it when the turn ends or asks the person. Shutdown ends every hold. Engine's failures are logged once per thread and never reach the turn. Outside a workspace (no `/run/libraos/identity`, or no Engine) it subscribes to nothing and runs nothing. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Merges together with libraos/core#2063 (Engine `workspace hold`) and the gateway's `feat/2061-self-holds`.

Upstream files:

- `apps/server/src/server.ts` — Starts the workspace turn holds beside the other agentd reactors. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

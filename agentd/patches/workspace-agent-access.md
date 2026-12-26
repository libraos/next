# Workspace card: Allow AI sessions

- `packages/contracts/src/rpc.ts`: declare `agentd.workspaceAgentAccess` and `agentd.workspaceAgentAccessDisclosure`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/clientRpcPermissions.ts`: both change or lead to a change of Engine configuration on this host, like the workspace's other actions. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts`: route both methods to the agentd bridge. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts`: count both methods under `agentd`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json`: the row's, the question's and the refusals' copy. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

A workspace's details gain Allow AI sessions when Engine's `workspace list --json` reports `agent_access`; an older Engine shows nothing new. Turning it off runs `workspace set NAME agent-access off --json` on the person's click, asks nothing, and reads the list again. The card says "Opened by an AI session." when Engine reports `opened_by: agent`.

Turning it on first reads `workspace set NAME agent-access --disclosure --json` and shows Engine's text as Engine wrote it, untranslated, under one translated line. On Allow it runs `workspace set NAME agent-access on --confirm SHA256 --json` with the digest Engine printed beside that text, so no terminal is needed. Next neither computes nor keeps the digest, and reads the text again for each question. `disclosure_mismatch` (the workspace or Engine's words changed) reads the text again and asks again; Allow is never repeated on its own.

An Engine before `--disclosure` refuses the flag (a `usage` error): the question is then Next's own sentence on what the person's AI sessions may do, and Allow runs `on` without `--confirm`. Engine turns it on only when its input is a terminal, so it refuses (`agent_not_allowed`) and the row gives the command to run in the person's own terminal. The switch is not offered to agents through MCP: Engine refuses it to agent sessions and workers by design.

Engine's refusals of an agent session (`agent_access_off`, `agent_not_allowed`, `agent_open_off`, `agent_limit_over`, `agent_rate_limited`) and `not_workspace_person` read as plain sentences wherever a workspace refusal is shown.

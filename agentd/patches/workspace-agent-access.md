# Workspace card: Allow AI sessions

- `packages/contracts/src/rpc.ts`: declare `agentd.workspaceAgentAccess`.
- `packages/contracts/src/clientRpcPermissions.ts`: it changes Engine configuration on this host, like the workspace's other actions.
- `apps/server/src/ws.ts`: route the method to the agentd bridge.
- `apps/server/src/observability/RpcInstrumentation.ts`: count the method under `agentd`.
- `apps/web/src/i18n/translations/*.json`: the row's, the question's and the refusals' copy.

A workspace's details gain Allow AI sessions when Engine's `workspace list --json` reports `agent_access`; an older Engine shows nothing new. The switch runs `workspace set NAME agent-access on|off --json` on the person's click and reads the list again. Turning it off asks nothing; turning it on first says in one sentence what the person's own AI sessions may then do. The card says "Opened by an AI session." when Engine reports `opened_by: agent`.

Engine turns the switch on only when its input is a terminal, so from the app it can turn it off but refuses on (`agent_not_allowed`); the row then gives the command to run in the person's own terminal. The switch is not offered to agents through MCP: Engine refuses it to agent sessions and workers by design.

Engine's refusals of an agent session (`agent_access_off`, `agent_not_allowed`, `agent_open_off`, `agent_limit_over`, `agent_rate_limited`) and `not_workspace_person` read as plain sentences wherever a workspace refusal is shown.

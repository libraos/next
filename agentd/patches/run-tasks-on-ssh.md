# Run tasks on: an SSH host

- `packages/contracts/src/rpc.ts`: declare `agentd.sshHosts`, the person's SSH hosts in Engine.
- `packages/contracts/src/settings.ts`: keep `agentdRunTasksTargets` (`ssh:NAME` per environment id, since a host is one Engine's entry) as a client setting on this machine.
- `apps/server/src/auth/RpcAuthorization.ts`: `agentd.sshHosts` is a read, like `agentd.workspaces`.
- `apps/server/src/ws.ts`: route the method to the agentd bridge.
- `apps/server/src/observability/RpcInstrumentation.ts`: count the method under `agentd`.
- `apps/web/src/i18n/translations/*.json`: the setting's and the Run on picker's copy.

Settings → Workers → Run tasks on lists each SSH host Engine's `env list --json` names, with user@host. Choosing one keeps `ssh:NAME` on this machine for that environment; This machine, Cloud Workers or Stop using it clears it, and a team admin's lock on the account's choice leaves the hosts choosable. Hand to a worker then starts the task with `new … --to ssh:NAME --no-start` and `handoff dispatch`, never routed, with the budget's minutes only (Engine refuses a dollar cap there), and Run on can change it for one task. A host Engine no longer lists, or the team's policy refuses, says so, and the select and tasks are on this machine. The plan's summary names the host and its time limit, never a dollar cap. An Engine without `env` shows no hosts. Retry, Start anyway and Release don't ask this machine's Claude Code trust for a task on an SSH host (Engine's `worker_env` only), and the thread's LibraOS Engine workers name the SSH host a worker runs on and, on Hand to a worker, the one it starts on; the heading keeps naming where the chat's own hand-offs go, which follow Run tasks on.

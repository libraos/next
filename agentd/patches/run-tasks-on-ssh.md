# Run tasks on: an SSH host

- `packages/contracts/src/rpc.ts`: declare `agentd.sshHosts`, the person's SSH hosts in Engine.
- `packages/contracts/src/settings.ts`: keep `agentdRunTasksTarget` (null or `ssh:NAME`) as a client setting on this machine.
- `apps/server/src/auth/RpcAuthorization.ts`: `agentd.sshHosts` is a read, like `agentd.workspaces`.
- `apps/server/src/ws.ts`: route the method to the agentd bridge.
- `apps/server/src/observability/RpcInstrumentation.ts`: count the method under `agentd`.
- `apps/web/src/i18n/translations/*.json`: the setting's and the Run on picker's copy.

Settings → Workers → Run tasks on lists each SSH host Engine's `env list --json` names, with user@host. Choosing one keeps `ssh:NAME` on this machine; This machine or Cloud Workers clears it. Hand to a worker then starts the task with `new … --to ssh:NAME --no-start` and `handoff dispatch`, never routed, with the budget's minutes only (Engine refuses a dollar cap there), and Run on can change it for one task. A host Engine no longer lists says so, and tasks run on this machine. An Engine without `env` shows no hosts. Retry, Start anyway and Release don't ask this machine's Claude Code trust for a task on an SSH host (Engine's `worker_env`, else the app's own start of it), and the thread's LibraOS Engine workers name the SSH host a worker runs on and the one new tasks start on.

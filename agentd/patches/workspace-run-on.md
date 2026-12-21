# Run on: a workspace

- `packages/contracts/src/rpc.ts`: declare `agentd.workspaceTasks`, the tasks of each workspace this computer can reach. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/auth/RpcAuthorization.ts`: `agentd.workspaceTasks` is a read, like `agentd.workspaces`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts`: route the method to the agentd bridge. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts`: count the method under `agentd`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json`: the picker's and the task pane's copy. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

The Hand to a worker form's Run on lists each workspace this computer holds the key of, with its state; where there was only the Run in the cloud checkbox it becomes that picker once a workspace exists. Start runs Engine's `workspace new NAME --repo OWNER/REPO …`, which wakes a saved workspace and starts the task in its own checkout of the repository, so this checkout's branch, git identity and worker sign-in are not asked. The Background tasks pane lists each workspace's tasks from `workspace tasks NAME --json`, which Engine answers from its record and never wakes a saved workspace for; the rows are shown as text.

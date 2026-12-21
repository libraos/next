# A task card shows a cloud task's live progress and its changes

A cloud task's card showed only where it ran, its state, time and cost until it ended, and its changes only after pulling the branch.

- **Live progress.** While a cloud task runs, the card reads the task again every 5 s while it is on screen (`liveTask`, polling `handoff show`) and shows Engine's latest step (`cloud.progress_latest`) under the state: the phase in words and the step's text. **Show progress** opens `agentd.subscribeTaskProgress`, which polls `handoff progress ID --after SEQ --json` every 5 s, sends only the new steps, and ends when the task's state is final or the Job API keeps no progress (`unsupported`). The card lists the last 100 steps, scrolled to the newest unless the person scrolled up.
- **Changes.** A finished task with Engine's `worker_changes` shows `+A -D · N files`; choosing it opens the existing Review changes dialog from the card, compared in the thread's checkout. When GitHub doesn't have the branch (an uploaded job, a branch not pushed yet, a task with no GitHub repository), the review reads the checkout's own `agentd/ID` branch (else the task's recorded branch) against `HEAD`, and says so in the dialog. That read needs `filesystem:read`, as the checkout's diff preview does, and a checkout of the task's repository: its origin is the task's GitHub project, or it shares a Git directory with the folder Engine recorded for the task (`origin.dir`, `worker_cwd`). Without the scope the review is GitHub's alone, as before.
- **Older Engine.** Each part shows only when its field is present: without `progress_latest` or `worker_changes` the card is as before, and no progress stream is opened.

## Upstream files changed

- `packages/contracts/src/rpc.ts`: the `agentd.subscribeTaskProgress` stream. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/client-runtime/src/rpc/client.ts`: list it as a subscription. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts`: route it to the bridge; tell the cloud review whether the session holds `filesystem:read`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.test.ts`: only a session with `filesystem:read` has the review read the checkout. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/auth/RpcAuthorization.ts`: read scope, as for the task's output; a note that the review's checkout read also takes `filesystem:read`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts`: count it under agentd. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json`: the card's and dialog's new copy. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/workers.md`: the progress line, Show progress and the changes line.

Ours: `packages/contracts/src/agentd.ts` (progress and changes on `handoff show`, `handoff progress`, the review's source), `packages/client-runtime/src/state/agentd.ts` (`liveTask`, `taskProgress`), `apps/web/src/lib/agentdState.ts`, `apps/server/src/agentd/` (`AgentdBridge.ts`, `agentdJson.ts`, `agentdCommands.ts`, `agentdCloudReview.ts`, and tests), `apps/web/src/components/agentd/` (`ThreadTaskCard.tsx`, `threadTaskCard.logic.ts`, `CloudTaskReview.tsx`, and tests).

## Not done here

- Local tasks get no progress line: Engine gives `progress_latest` for cloud tasks only. A local task with `worker_changes` does show the changes line, read from its branch in the checkout.
- The mobile app shows no thread task cards, so it has neither part.

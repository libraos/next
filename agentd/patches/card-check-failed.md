# A task card says Check failed, not Not started, when a worker's check failed

Issue: a local worker claimed a thread's task, committed and ended its turn. LibraOS Engine ran the check on its commits, the check failed, and Engine released the claim: the task was `offered` again with its branch kept. The thread's card then read "Not started" with Retry, as for a task no worker ever took, though the task had a commit and had cost money. The thread's continuation row also named the task by its id.

- **Engine's record.** The server marks a task `workedOn` when a worker claimed it before (a claim in its history) or an ended worker's branch carries changes (its result's diff stat).
- **The card.** An offered local task with no worker running is `stopped` when it was worked on or its check failed. It reads Check failed, with the check's failing line under it, or Worker stopped when no check failed. It offers Re-run check (the Background tasks panel's button) when the task has a check, Pull to local when it has a branch, and Details. Not started and Retry stay for a task no worker took.
- **The continuation row** reads `Task “<title>” ended`: the first line of the task's title, clipped, else its id.

Upstream files changed:

- `apps/web/src/i18n/translations/*.json`: "Check failed", translated where the locale is, and "Worker stopped" moved where the card uses it. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

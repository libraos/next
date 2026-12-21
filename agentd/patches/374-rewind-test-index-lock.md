# 374: the task-folder rewind test no longer races a recreated worktree's index refresh

`Unit tests (server 5/6)` failed in `CheckpointRollbackService.taskFolder.test.ts`, "restores a task. This file matches upstream in [the December 20 sync](sync-2026-12-20.md).
folder storage cleanup removed before rewinding it", with `Git's index is locked` from the rewind's
checkpoint restore. The rewind recreates the removed checkout and restores into it at once; on the
live clock the new worktree swaps in a refreshed index about a second later, briefly holding
`index.lock`. Upstream's #42316 put the test clock only on the thread's first `taskFolders.create`,
not on the recreate path. It failed about 1 run in 12 under parallel load here, and none in 20 with the fix.

## Changed

- `apps/server/src/orchestration-v2/CheckpointRollbackService.taskFolder.test.ts`: the test's. This file matches upstream in [the December 20 sync](sync-2026-12-20.md).
  `GitWorkflowService` mock runs `createWorktree` under `TestClock.layer()`, as #42316 does for the
  first create. Drop it when upstream covers the recreate path.

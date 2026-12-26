# A chat hand-off's outcome shows even when the turn loses Engine's answer

- `apps/server/src/orchestration-v2/PullRequestSyncReactor.ts`: exports `COMMAND_START`, `shellScript` and `shellCode`, so a hand-off command is told from quoted text, heredocs and Codex's `sh -lc` wrapper by the parser that already does so for pull request commands.

Each attempt an agent's turn makes to hand work to LibraOS Engine (its `handoff_offer` tool, `tools_more` or a Code Mode script calling it, or `handoff offer` or `new` of Engine's CLI in a shell) is followed until its outcome is shown, also after the turn ends (`apps/server/src/agentd/offerOutcome.ts`, `ThreadTasks.ts`).

- **Accepted.** Only Engine's own answer to the call links a task's card. At the turn's end Engine's record stands in for lost answers only when what it ties to this turn alone (same provider session kind, folder and time, no other thread at work there) accounts for all of them.
- **Refused.** Only Engine's own error, when nothing else in the command can have printed it. Engine makes the task last, so `handoff offer` that fails made none; a failed `new` can leave one, and so can an error that reads as a timeout or lost connection, so those stay unknown.
- **Unknown.** Everything else, and it never invites a retry. Engine's list is read at the turn's end and at most six more times over 30 minutes; a task made from the folder since is named as one the hand-off may have made, never linked.

Attempts are kept in memory: a server restart in the middle of a turn loses that turn's.

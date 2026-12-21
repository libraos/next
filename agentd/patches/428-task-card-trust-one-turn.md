# 428: the thread's task card offers Trust from the worker's note; one turn per task end

Follow-ups to cloud-first routing found in an end-to-end run.

- **Start problem.** While a task is offered, `agentd.task` carries `startProblem`: Engine's `worker_note`, else the last `dispatch failed` / `dispatch readiness` note in its history since the task was last taken. The card reads it before `note`, which a routing note can fill and so hid why the worker didn't start. A start problem shows **Not started** at once.
- **Trust this repository.** Shown for a start problem about trust, and for a failed **Retry** whose error is. It asks unless Claude Code trusts the checkout itself (`confirmTrust`), as a trusted parent folder may not cover the worker's worktree, then records the trust for the checkout and starts the task again. **Retry** alone still counts a parent's trust.
- **Starting.** For the first two minutes of an offer with no start problem, the card shows **Starting…** with no **Retry**.
- **GitHub copy.** For `github_not_ready`, Engine's `route_detail` code (`not_found`, `app_not_installed`), or an **Install App** link, says the GitHub App isn't installed on this repository.
- **One turn per task end.** When a handoff ends, Engine types its note ("senders hear back") into the chat session that offered it, through Claude Code's messaging socket, which its MCP server inherits. Claude Code runs a turn on it, and Next showed that wake as the provider's generic "Background task completed." before ThreadTasks' turn with the result. `ThreadTaskWakes` (ours) lets `ThreadTasks` answer for `ProviderContinuationService`: a continuation that reported no background work of its own (no notification, no detail), in a thread whose linked task ended in the last five minutes, is dropped as the archived-thread case drops one. The note can come before the 15 s poll, so the gate reads Engine once for a thread still waiting on a task. A wake with its own background work (a command, a subagent, Monitor) still continues. The rule is the same for every provider; only Claude Code has a door Engine pushes into from Next today.
- **Run tasks on.** The team-owner refusal is for Console's `owner_only` only; `missing_scope` says this sign-in can't change it (sign in again, or Console → Workers); any other refusal names its code.

## Upstream files changed

- `apps/server/src/orchestration-v2/ProviderContinuationService.ts`: drop a wake `ThreadTaskWakes` absorbs (read optionally), as it drops one for an archived thread. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/orchestration-v2/ProviderContinuationService.test.ts`: the absorbed wake, and the wakes that still continue. This file matches upstream in [the December 20 sync](sync-2026-12-20.md).
- `apps/server/src/server.ts`: one `ThreadTaskWakes` for the runtime and `ThreadTasks`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

- `apps/web/src/i18n/translations/*.json`: the GitHub App copy in every language. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/workers.md`: Starting…, Trust this repository, and the sign-in that can't change Run tasks on.

Ours: `packages/contracts/src/agentd.ts` (`startProblem`, `confirmTrust`), `packages/shared/src/agentdHandoffOffer.ts` (`githubRefusal`, and test), `apps/server/src/agentd/agentdJson.ts`, `claudeTrust.ts`, `AgentdBridge.ts`, `ThreadTasks.ts` (and tests), `threadTaskWakes.ts`, `apps/server/src/gateway/gatewayCredits.ts` (and test), `apps/web/src/components/agentd/ThreadTaskCard.tsx` (and browser test), `threadTaskCard.logic.ts`, `cloudRouting.logic.ts` (and tests).

## Not done here

- Claude Code still runs the turn Engine's note starts; Next only stops showing it as a second turn, and that turn's frames are dropped. Engine not pushing its note into a session whose handoffs a Next thread follows (or a per-offer opt-out) would save that turn.
- A task's end time is kept in memory: after a restart, a note that arrives for an end reported before it is shown again.

# 724: a thread's handed-off tasks show as cards, and the thread goes on when one ends

Under **Run tasks on → Cloud Workers first**, the chat agent hands code changes to a LibraOS Engine worker with the agentd MCP tool `handoff_offer` (the rule it is told is in `724-chat-cloud-handoff-rule.md`). This change makes each task a thread handed off visible in that thread and brings its result back.

- **Card.** A task offered by the thread's agent (`handoff_offer`'s answer, kept on the compacted wire output as `agentdHandoff`) or by Hand to a worker in the thread (`/hand-to-worker`, ⌘K: a `system_notice` carrying `agentdHandoff` on the thread's latest run) shows as a card in the timeline. It shows where the task runs and why (Engine's `placement` / `route_reason`, from the offer answer when Engine sends them, else from the task), the cap and Cancel; then state, active time and cost; then the verdict, check, branch, **Open PR**, **Pull to local** and **Continue**. A fallback or a start that failed names its reason and the fix: Upgrade, Buy credits, Turn on overage, Install App, Connect GitHub, Set up Cloud Workers, Trust this repository and Retry, or install instructions. Live state comes from Engine (`handoff list` and `handoff show` through the bridge); the app keeps no copy of it.
- **Thread goes on.** `apps/server/src/agentd/ThreadTasks.ts` records which thread offered which task (`agentd-thread-tasks.json` in the server's state folder: thread, task id, whether its end was reported). While one is open it reads Engine's list every 15 seconds, also with no client open, and when a task ends it queues one turn in its thread (`queue_after_active`, through the before-send hooks like the automatic continuation). The message holds only Engine's words, the branch and numbers; the agent reads the rest with `handoff_show`. It asks for a reply in the language of the person's messages, in plain words: what changed, whether the check passed and what to do next (the card's Pull to local, Continue and Open pull request), with no ids, branch names, commits or git steps unless the person asks.
- **Pull to local** fetches the task's branch (a cloud task's from origin) and fast-forwards or merges it into the thread's checkout. It never runs on its own; over uncommitted changes it asks first and then only fast-forwards; a conflicting merge is undone; and it stops, as for a conflict, rather than replace a file Git ignores anywhere in the checkout (a local config the branch starts tracking), also when the Code project opens a subfolder of it.
- **Not started.** A local task still offered with no worker two minutes after it was made, or one Engine noted a failed start for, shows Not started with Engine's reason and Retry, so no task sits offered unseen.
- **Continue** puts "Continue task … on its branch …:" in the composer, so the follow-up is handed off on that branch.
- **Team members** (Console's route block `member: true`, `admin`, `reason: member_limit`): the card says to ask the team admin, by name and email when Console sends them, and shows no money buttons; money URLs are dropped for members whatever Console sends. Run tasks on reads "Your team admin sets this" and cannot be changed.

## Upstream files changed

- `packages/shared/src/toolOutput.ts`: keep the handoff an agentd `handoff_offer` names on the compacted tool output; `agentdHandoffFromToolItem`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/shared/package.json`: export `agentdHandoffOffer` and `agentdThreadTask`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/orchestrationV2.ts`: optional `agentdHandoff` on `system_notice`, in the domain and JSON schemas. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/rpc.ts`: the `agentd.linkThreadTask` and `agentd.pullTaskBranch` RPCs. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/clientRpcPermissions.ts`: both need the orchestration-operate scope, as starting a task does. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts`: name the two RPCs' span group. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/orchestration-v2/Orchestrator.ts`: `noteRunSystemNotice` can carry `agentdHandoff`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/server.ts`: start `ThreadTasks` beside the automatic continuation. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts`: route the two RPCs to `ThreadTasks`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/session-logic.ts`: an `agentd-task` timeline entry after a `handoff_offer` tool call and for a notice carrying `agentdHandoff`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/MessagesTimeline.logic.ts`: the `agentd-task` row kind (run id, kept through attempt folds, equality). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/MessagesTimeline.tsx`: render the row as the task card. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/session-logic.test.ts`: the two ways a card enters the timeline, and none for a failed offer. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Ours: `packages/shared/src/agentdHandoffOffer.ts`, `packages/shared/src/agentdThreadTask.ts` (and tests), `packages/contracts/src/agentd.ts` (link and pull inputs), `packages/contracts/src/libraosGateway.ts` (route block `member`, `admin`, `member_limit`), `packages/client-runtime/src/state/agentd.ts`, `apps/server/src/agentd/ThreadTasks.ts` (and tests), `apps/server/src/gateway/gatewayCredits.ts` (and test), `apps/web/src/components/agentd/ThreadTaskCard.tsx` (and browser test), `threadTaskCard.logic.ts` (and test), `RunTasksOnSetting.tsx`, `cloudRouting.logic.ts` (`member_limit`), `taskPlan.tsx` (links a task started from a thread; no allowance money prompt for a member), `StartTaskDialog.browser.test.tsx`, `AgentdBackgroundTaskRow.tsx` (Stop can read Cancel), `apps/web/src/components/chat/ThreadDetailsAgentdWorkers.tsx` (names the account's Run tasks on under routing), `apps/web/src/lib/agentdState.ts`, `apps/web/src/i18n/translations/*.json` (regenerated, zh filled), `docs/user/workers.md`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

## Not done here

- The native mobile app shows the agent's tool call and the notice as text, not as the card.
- The card has no list of changed files: Engine's task record carries none. Open PR (the task's PR, else GitHub's compare page) stands in for the diff.
- Without a route block from Console or route fields in Engine's offer answer the card shows only what the task itself says.

## Windows, macOS and Linux

Pull to local runs `git` with arguments only (no shell), in the thread's checkout. The link file is JSON beside the server's other state. Checked on Linux with unit and integration tests only.

# Requests for workers or parallel work reach LibraOS Engine, and a task's card shows its own cost

Asked to "plan it, then run all 4 in parallel", an agent started its provider's own subagents and showed the plan afterwards. Only a message that named Engine reached its workers.

When a person asks, in any words, for workers, background work or several pieces of work at the same time, the agent now answers with a plan only: one task per piece, each with goal, acceptance criteria, check and budget, and which tasks wait because they share a file. After one yes it makes one `handoff_plan` call and ends its turn. An ordinary single request, and anything the person wants done in the chat, stays as it was. Without the agentd tools the agent does the work in the chat and says so in one line.

The rule is in two places:

- `PARALLEL_WORK_SECTION`, a section of the session's instructions, with and without orchestration tools, so every provider gets it. It names the two Engine session notes it replaces: do small work here, and start every item before reporting a plan.
- `parallelWorkNote`, the same rule in short, after the person's words on each message in a top-level thread while tasks run on this machine and Engine answered. It carries **Default budget**. In real runs with Claude Opus the section alone was not followed (three wordings, three runs); with the note it was. Under Cloud Workers first the `<run_tasks_on>` block says the same in one line.

A yes to the plan last shown starts it; a requested change gets a new plan. Under Cloud Workers first there is no Engine plan, because `handoff_plan` offers to this machine only: the agreed tasks are separate offers, each reported by itself, and one that shares a file with another is offered once that one has ended. The plan card, its total and the one report below are for tasks on this machine.

`ThreadTasks` reports a plan's tasks in one turn, when the last has ended. It reports earlier when one ended without finishing or with a failed check, or when no other task works: the rest waits for the person or was refused. The message lists each task's branch, check and own cost and Engine's total for the plan, calls the amounts estimates, asks for one table and has the agent close the plan's root. An end that waits for that turn is held in memory and looked at again on each pass, so it is also told when the task it waits for runs out of budget or is refused. After a restart a held end is told only with the plan's next one. The report lists every ended task, also one an earlier turn told of, which it marks **already reported**. A task counts as ended only while Engine still says so: one whose stopped worker was started again keeps the plan open. A plan's state goes once no end is held or to come, and a thread's when it is deleted. Which tasks a plan has comes from Engine alone: `body.state` marks the root and says how many, `children` lists them and `plan_root` confirms each. Unless this thread has the root and exactly that many confirmed tasks, each end, a held one too, is told as any other task's and nothing asks the agent to close the plan. The root's own end gets no turn.

Engine's `handoff show` gives a plan's root and all its tasks one cost table for the whole plan. `costUsd` of a plan's task is now the sum of the lines whose `job` is the task, and unknown when it has none, one has no price or a line or section is in a shape not known here. A task in no plan keeps the table's total. The root has no cost of its own; its card says **Plan total** and, once closed, **Finished**. The card reads the total again when a task of the plan moves, and an ended task's or plan's cost 10 and 90 seconds after the end, because Engine prices a run's last request on a later pass. Cost lines and `children` are read leniently: a shape not known here loses the amount or the plan, never the task. If Engine words `body.state` differently, the root is an ordinary task here: its card shows the plan's total as its own cost, and its end gets a turn.

## Upstream files changed

- `packages/provider-core/src/server/orchestrationInstructions.ts`: the section, the note, a narrower line on native subagents and the Cloud Workers first bullet (and tests).
- `apps/server/src/provider/agentContextBudget.json`: the measured size with the section, 1,289 bytes more for each session.

Ours: `packages/contracts/src/agentd.ts`, `packages/shared/src/agentdThreadTask.ts`, `apps/server/src/agentd/agentdJson.ts`, `apps/server/src/agentd/cloudHandoffRule.ts`, `apps/server/src/agentd/ThreadTasks.ts` and `threadPlans.ts` beside it, `apps/web/src/components/agentd/ThreadTaskCard.tsx`, `apps/web/src/components/agentd/AgentdBackgroundTaskRow.tsx`, `apps/web/src/components/agentd/backgroundTasks.logic.ts`, `threadTaskCard.logic.ts` and `WorkspaceTasksSection.tsx` beside it (and tests), the web catalogs, and in `evals/mcp-tool-use` the local form of `runTasksOn`, Engine's `handoff_plan` and three cases.

## Not checked

The eval cases were not run against a model (no key for them here); their grader's tests were. The real runs used Claude Code only: Codex and the other providers get the same text, but no run shows how they follow it. Cloud Workers first was not run either. Mobile shows no task cost, so nothing changed there.

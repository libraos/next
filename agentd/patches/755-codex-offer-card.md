# 755: an offer made inside a Codex Code Mode script gets its task card

Codex CLI runs in Code Mode: each tool call is a line of a JavaScript `exec` script, and an agent reaches Engine's unlisted `handoff_offer` through `tools_more`. The offer was then no tool call Next recognised, so the thread showed no task card, its end never continued the thread, and the "The agent says work is left" offer invited a duplicate task.

- **Engine's record.** `apps/server/src/agentd/ThreadTasks.ts` reads Engine's list when a thread's turn ends and links a handoff Engine made during that turn (`handoff show`'s `created`), from the thread's folder (the list's `origin.dir`, else `worker_cwd`, compared as the same folder by device and inode, since macOS paths are case-insensitive), by a chat session of the thread's provider (`origin.tool`, else the `from` session's prefix), that no thread has yet. It links through the same path as Hand to a worker: a notice card on that turn, Cancel and the continuation when the task ends. If another thread worked in the same folder during the turn it links nothing, as the record cannot tell whose offer it was. A subagent thread's turn links nothing itself; its parent's does. A failed Engine read is logged at debug only, since Engine is not set up everywhere.
- **Fast path.** A `tools_more` call (`mcp__agentd__tools_more`, `agentd.tools_more`, `agentd_tools_more`) or a Code Mode script (`exec`, `execute`) whose output carries Engine's offer answer (a `hof-…` id with `placement`) is read as the offer, so the card shows at once. Each printed block of a script is read, not only the first.
- **No duplicate offer.** A turn with a task card, by either path or by Hand to a worker, shows no "The agent says work is left" offer.

## Upstream files changed

- `packages/shared/src/toolOutput.ts`: keep the offer a `tools_more` call or a Code Mode script carries on the compacted output; `agentdHandoffFromToolItem` reads those tools too. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/server.ts`: give `ThreadTasks` the project store, for a thread's folder. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/MessagesTimeline.logic.ts`: mark an assistant reply `handedOff` when its turn has a task card. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/TimelineAssistantRows.tsx`: no work-left offer under a reply marked `handedOff`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/MessagesTimeline.logic.test.ts`, `apps/web/src/session-logic.test.ts`: the mark, and a script's card. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/workers.md`: a card can be missing while two sessions work in one folder.

Ours: `packages/shared/src/agentdHandoffOffer.ts` (and test), `packages/contracts/src/agentd.ts` (`from` and `origin` on a list row), `apps/server/src/agentd/AgentdBridge.ts` (`recentHandoffs`), `apps/server/src/agentd/ThreadTasks.ts` (and tests).

## Not done here

- The card from Engine's record appears when the turn ends, not when the offer is made; until it arrives (a moment), the work-left offer can show.
- After a server restart, a turn that started before it is not known as running, so the two-threads check cannot see it.
- The automatic continuation (`AutoContinuationReactor`) still reads a "remaining" status line in a turn that handed off its work.

# Background tasks: a narrow card keeps its title, details and branch readable

In a narrow Background tasks panel, a finished cloud task's actions squeezed its title to a few
characters, its costs and branch wrapped into a column a few words wide, and **Next step** printed
Engine's `verdict.next`, which is written for the agent waiting on the task.

- The card is a container (`@container/task`). Its actions wrap under the title when they would leave
  the title less than its flex basis, so the title keeps a full line.
- Costs and branch are label/value pairs under the header, across the card: two columns, one when the
  card is narrower than `@xs`. The branch is one monospace token cut in the middle, with the whole name
  on hover and a copy button. The Workers page's cloud list uses the same pairs.
- **Next step** is gone. A finished task whose check didn't run says **Not verified: no check ran**; a
  failed check says **Check failed** with its failing tests or packages; a passed check adds no line.

## Upstream files changed

- `apps/web/src/i18n/translations/*.json`: the new labels and check lines in every language. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  (Chinese translated from the strings they replace), the old `Label: value` strings dropped.

Ours: `apps/web/src/components/agentd/BackgroundTaskCard.tsx`, `AgentdBackgroundTaskRow.tsx`, See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
`AgentdPageWorkers.tsx`, `CloudTaskReview.tsx` (wrapped review buttons start at the left),
`backgroundTasks.logic.ts` (`finishedAgentdTaskCheck`, and test), `BackgroundTasksPane.browser.test.tsx`.

# A thread waits on the person while a task it handed off does

- `packages/contracts/src/orchestrationV2.ts`: a thread's `agentdTaskWaits`, for tasks that started and wait; an entry names its `reason`.
- `packages/shared/src/orchestrationV2PendingBackgroundWork.ts`: one wait per kind, each with its own id, so each has its own words and alert.
- `packages/client-runtime/src/state/threadExecution.ts`: word the new waits.
- `packages/client-runtime/src/state/threadExecution.test.ts`: its test.
- `apps/server/src/orchestration-v2/Orchestrator.ts`: `noteRefusedTasks` writes a changed reason too, and keeps the two lists apart.
- `apps/server/src/orchestration-v2/ProjectionStore.ts`: a thread's waits come from both lists.
- `apps/server/src/orchestration-v2/ProjectionStore.test.ts`: its test.
- `apps/server/src/orchestration-v2/ThreadForkService.ts`: a fork does not wait on its source's tasks.
- `apps/server/src/orchestration-v2/ThreadForkService.test.ts`: its test.
- `apps/web/src/components/chat/BackgroundWorkDetails.tsx`: a waiting task's row leads to a task of the same kind of wait.
- `apps/web/src/components/chat/ThreadActivityBanners.tsx`: the type of that action.
- `apps/web/src/components/chat/useThreadLifecycle.tsx`: the type of that action.
- `docs/user/workers.md`: when a chat waits for the person because of a task.
- `apps/web/src/i18n/translations/de.json`: the new copy.
- `apps/web/src/i18n/translations/en.json`: the new copy.
- `apps/web/src/i18n/translations/es.json`: the new copy.
- `apps/web/src/i18n/translations/fr.json`: the new copy.
- `apps/web/src/i18n/translations/ja.json`: the new copy.
- `apps/web/src/i18n/translations/ko.json`: the new copy.
- `apps/web/src/i18n/translations/pl.json`: the new copy.
- `apps/web/src/i18n/translations/pt-BR.json`: the new copy.
- `apps/web/src/i18n/translations/ru.json`: the new copy.
- `apps/web/src/i18n/translations/sv.json`: the new copy.
- `apps/web/src/i18n/translations/zh.json`: the new copy.
- `apps/mobile/src/i18n/translations/de.json`: the new copy.
- `apps/mobile/src/i18n/translations/en.json`: the new copy.
- `apps/mobile/src/i18n/translations/es.json`: the new copy.
- `apps/mobile/src/i18n/translations/fr.json`: the new copy.
- `apps/mobile/src/i18n/translations/ja.json`: the new copy.
- `apps/mobile/src/i18n/translations/ko.json`: the new copy.
- `apps/mobile/src/i18n/translations/pl.json`: the new copy.
- `apps/mobile/src/i18n/translations/pt-BR.json`: the new copy.
- `apps/mobile/src/i18n/translations/ru.json`: the new copy.
- `apps/mobile/src/i18n/translations/sv.json`: the new copy.
- `apps/mobile/src/i18n/translations/zh.json`: the new copy.

A task refused at start already marked its thread (`726-untrusted-project-start.md`). The same mark now also stands while a started task waits: its worker asks something, its budget is spent, or Engine holds a pending approval for it.

Only a refused start gets a turn in the thread. The other waits are the person's to end, and a turn costs model use.

The card and the server read one predicate, `threadTaskWait` in `packages/shared/src/agentdThreadTask.ts`. "Approval" is said only for an approval Engine lists. Engine's list has no budget state: it says `auth-required` for a spent budget and for a pending approval alike. A task in that state with no listed approval is therefore read on its own, once until the list shows it changed, and is said to wait for a person when that names no spent budget either. When the approvals can't be read, the last answer stands.

A local worker stopped at its minutes is not in that state: the list says `working` with no worker running, as it also does for a moment when a worker ends. Such a task is read on its own too, a few times until its record names the stop, because the list never shows that record. It waits for a higher budget unless a session took it over, which leaves no worker to start again.

The card follows the thread's mark. Its own copy of the approvals is read again only when Engine's list changes, so once the mark is cleared the approvals in that copy count as answered, and only another one makes the card wait again.

Background tasks reads a waiting or linked task that Engine's list leaves out by its id and shows its real row. The wait itself is no row there.

Approvals are read once per poll, only while a thread waits on a task, and apart from the ends of tasks: that read can take a minute, and a provider's wake waits ten seconds to learn whether a task ended. For the same reason a wake does not wait for the poll: it reads the list and its own thread's tasks itself, and each end is reported when it is read. Marking an end is what makes it one turn, as only the pass that marked it starts the turn.

Only a task its offer's answer or Hand to a worker ties to the thread marks it. A task linked by time and folder alone can be another session's; its end still continues the thread, as before.

The new waits have an id prefix of their own. A client from before them words every id with the refused start's prefix as "A task did not start", and shows any other id by its description. The waits have a list of their own on the thread for the same client: where it derives them from the thread itself, it words every entry of `agentdRefusedTasks` as a refused start, and drops a field it does not know.

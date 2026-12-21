# 522 — A cloud task follows the session's model entry

The model picker says where a session's turns are billed, but **Hand to a worker → Run in the cloud** filled **Model access** from the LibraOS sign-in alone, so a session on its own API key started a cloud task on LibraOS credits. Model access now starts on the session's entry: a LibraOS Gateway entry on LibraOS, an own-key entry on **Your API key**. A subscription sign-in stays on this computer: the form falls back to the signed-in default and says why. The person's own choice still wins. First piece of #522; the per-task endpoint of a custom gateway needs the Engine side.

Ours: `apps/web/src/components/agentd/` (`startTask.logic.ts`, `StartTaskCloud.tsx`, `StartTaskDialog.tsx`, `TaskDraftCard.tsx` and their tests), `agentd/patches/522-cloud-task-follows-model-entry.md`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

## Upstream files changed

- `apps/web/src/i18n/translations/*.json` — The new line about a subscription sign-in staying on this computer, translated. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/workers.md` — What Model access starts on for a cloud task.

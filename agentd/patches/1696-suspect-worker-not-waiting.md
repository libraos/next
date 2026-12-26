# 1696 — A worker Engine is checking is not waiting for a person

Engine sets `worker_state = suspect` when one health look misses a worker (libraos/core#1696). That is Engine checking, not a person's turn, yet Background tasks, the thread card and the phone's Engine screen listed such a task under waiting and said "Waiting for a person". Now a suspect task stays under Running: its label is "Running" while Engine still reports the worker running, else "Checking the worker…". "Waiting for a person" stays for a question, an approval, a blocked worker, a budget stop or a failed or sign-in A2A state.

Ours: `apps/web/src/components/agentd/backgroundTasks.logic.ts` (+ test), `apps/web/src/components/agentd/threadTaskCard.logic.test.ts`, `apps/mobile/src/features/engine/engineScreen.ts` (+ test).

## Upstream files changed

- `apps/web/src/i18n/translations/*.json` — One new key, "Checking the worker…", in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

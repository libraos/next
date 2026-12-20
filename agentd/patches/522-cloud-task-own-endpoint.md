# 522 — A cloud task names the gateway it runs on

The cloud task itself starts on the person's custom gateway as described in `522-route-and-account.md` (Part 1). This note covers the task view only.

Engine's `handoff show` reports a byok endpoint job's `cloud.model_endpoint` as its origin only (core#1966). The server keeps it as `cloud.endpoint` (https origins only, re-derived so no path reaches the client), and the cloud task's summary and **Inference** line say **Your gateway https://…** and **Billed by your gateway https://…** in place of **Your API key** and **Billed by your provider**. The key and its file never reach the client.

Ours (no upstream counterpart):

- `packages/contracts/src/agentd.ts` — `AgentdHandoffShowJson.cloud.model_endpoint` and `AgentdTask.cloud.endpoint`.
- `apps/server/src/agentd/agentdJson.ts` — `endpointOrigin` and the field.
- `apps/web/src/components/agentd/AgentdBackgroundTaskRow.tsx` — the two lines.
- Tests: `AgentdBridge.test.ts`, `BackgroundTasksPane.browser.test.tsx`.

Upstream files changed:

- `apps/web/src/i18n/translations/*.json` — two more strings, translated in every locale.
- `docs/user/workers.md` — one sentence: the task names the gateway's address.

Surfaces: web and desktop share the view. `apps/mobile` shows no cloud task details; `apps/mobile-nitro` does not ship. Providers: the line follows the job's endpoint, so it is the same for every provider's gateway entry.

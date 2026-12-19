# 522 — A cloud task can carry the person's own endpoint

Engine takes a byok cloud job on the person's own endpoint since libraos/core#1966 (`--model-endpoint URL --model-format openai|anthropic|both --model-key-file F`). The app now carries it end to end: `AgentdCloudTaskInput.cloud` has `modelEndpoint`, `modelFormat` and `modelKeyFile`, the server passes them to `handoff offer --cloud --model-access byok`, and **Hand to a worker → Run in the cloud** fills them from the session's custom gateway entry. Nothing is stored: the key stays in its file on the selected machine, read by Engine at submit. The gateway key the server keeps for local sessions is not written out for a cloud task; the person chooses the key's file, as for official keys.

The form: a session on a custom gateway (`gw-<id>-<agent>`) starts **Model access** on **Your API key** and asks for the gateway's key file in place of the Anthropic/OpenAI fields, with a way back to them. A gateway that is not public https on port 443 (http, loopback, private or link-local hosts, another port) says a Cloud Worker can't reach it and shows the provider key fields. The job's tool follows the format as Engine picks it (openai → Codex, else Claude Code).

Refused by the server before anything is submitted: an endpoint without its format or an absolute key file, a non-https URL, an endpoint beside the provider key files (a job has one model credential), and an Engine whose `handoff offer --help` has no `--model-endpoint` (it would run the job on something else).

Ours (no upstream counterpart):

- `packages/contracts/src/agentd.ts` — `AgentdCloudModelEndpoint`, `AgentdCloudModelFormat` and the three optional fields.
- `apps/server/src/agentd/agentdCloud.ts` — the `endpoint` capability from the offer help, and the checks above.
- `apps/server/src/agentd/agentdCommands.ts` — the three flags on the cloud offer.
- `apps/web/src/components/agentd/startTask.logic.ts` — `entryGateway`; an endpoint's key file is not checked against a provider.
- `apps/web/src/components/agentd/StartTaskCloud.tsx` — the session gateway as the route, its key-file field and the unreachable note.
- Tests: `AgentdBridge.test.ts` (flags, refusals, older Engine), `startTask.logic.test.ts`, `StartTaskDialog.browser.test.tsx`.

Upstream files changed:

- `apps/web/src/i18n/translations/*.json` — six new strings for the gateway key file, translated in every locale.
- `docs/user/workers.md` — a cloud task from a session on your own gateway.

Surfaces: web and desktop share the form. `apps/mobile` has no cloud start form (as in the first piece); `apps/mobile-nitro` does not ship. Providers: a gateway's agents are Claude Code, Codex, opencode and Pi; Engine's cloud job runs Claude Code or Codex from the format, so an opencode or Pi session on a gateway sends its task to whichever of those the format serves.

The task view: Engine's `handoff show` reports a byok endpoint job's `cloud.model_endpoint` as its origin only. The server keeps it as `cloud.endpoint` (https origins only, re-derived so no path reaches the client), and the cloud task's summary and **Inference** line say **Your gateway https://…** and **Billed by your gateway https://…** in place of **Your API key** and **Billed by your provider**. Ours: `AgentdHandoffShowJson.cloud.model_endpoint` and `AgentdTask.cloud.endpoint` in `packages/contracts/src/agentd.ts`, `apps/server/src/agentd/agentdJson.ts`, `apps/web/src/components/agentd/AgentdBackgroundTaskRow.tsx`; tests in `AgentdBridge.test.ts` and `BackgroundTasksPane.browser.test.tsx`. Upstream: two more strings in `apps/web/src/i18n/translations/*.json`, translated; one sentence in `docs/user/workers.md`. `apps/mobile` shows no cloud task details.

Not done: a real cloud job against a real endpoint (Engine's side has not run one either).

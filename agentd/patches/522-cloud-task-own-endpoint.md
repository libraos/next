# 522 — A cloud task can carry the person's own endpoint

Engine takes a byok cloud job on the person's own endpoint since libraos/core#1966 (`--model-endpoint URL --model-format openai|anthropic|both --model-key-file F`). The app's cloud start now carries it: `AgentdCloudTaskInput.cloud` has `modelEndpoint`, `modelFormat` and `modelKeyFile`, and the server passes them to `handoff offer --cloud --model-access byok`. Nothing is stored: the key stays in its file on the selected machine, read by Engine at submit.

Refused before anything is submitted: an endpoint without its format or an absolute key file, a non-https URL, an endpoint beside the provider key files (a job has one model credential), and an Engine whose `handoff offer --help` has no `--model-endpoint` (it would run the job on something else).

Ours (no upstream counterpart):

- `packages/contracts/src/agentd.ts` — `AgentdCloudModelEndpoint`, `AgentdCloudModelFormat` and the three optional fields.
- `apps/server/src/agentd/agentdCloud.ts` — the `endpoint` capability from the offer help, and the checks above.
- `apps/server/src/agentd/agentdCommands.ts` — the three flags on the cloud offer.
- `apps/server/src/agentd/AgentdBridge.test.ts` — the flags sent, each refusal, and the older Engine.

Upstream files changed: none.

Not done: **Hand to a worker → Run in the cloud** does not offer the endpoint yet. The form's Your API key choice still asks for Anthropic/OpenAI key files; filling the endpoint from a custom-gateway session entry, and its translated copy, is the next piece.

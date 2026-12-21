# 903 — Enterprise: each LibraOS agent lists its own family (libraos/cloud#903)

Part C of libraos/cloud#900. Console's `GET /v1/plans` (cloud#902) says `"enterprise": true` at its top when the account, or a member's team, is on Enterprise; there the Gateway serves Claude only to Claude Code and GPT only to Codex, and refuses any other pairing with 403 `agent_not_allowed`. Without the field nothing changes.

- **Model lists.** The server reads the field at sign-in, at each model refresh (start, manual, retry) and whenever a client reads the plans; a change rewrites the Gateway agents' lists. Claude Code · LibraOS drops `openai/…`, Codex · LibraOS drops `anthropic/…`, opencode and Pi · LibraOS drop both (config, opencode's inline config and Pi's models.json, and the Gateway's live and kept answer for the connected key, which the agents' probes list in place of the config). Gemini and every other family stay in every agent until Antigravity · LibraOS ships (#901). The last answer is kept in a marker file, so a Console that does not answer at start leaves the lists as they were; sign-out clears it, and a new key whose plan Console did not say starts unsplit.
- **`agent_not_allowed`.** A failed turn on a LibraOS agent whose error carries the code or Console's words becomes Console's message plus "Start a new thread in the matching agent.", class `permission_error`, code `agent_not_allowed`, not retryable and with no reset: never a usage limit, a key problem or a raw API error, on every client.
- **Plan name.** On Enterprise the server names the account's plan "Enterprise" in the plans list (the current row), the balance (owner's and member's) and the current row of the team lists, so the account card, Settings and usage readings on every client say it.
- The Codex originator and User-Agent are untouched (#901).

Ours (no upstream counterpart):

- `packages/contracts/src/libraosGateway.ts` (+ test) — `enterprise` on the status; `libraosAgentNotAllowedMessage`.
- `apps/server/src/gateway/gatewaySetup.ts` (+ test) — `enterpriseAgentModels` and the split in each agent's list.
- `apps/server/src/gateway/gatewayCredits.ts` (+ test) — reads `enterprise`; names the plan.
- `apps/server/src/gateway/LibraosGateway.ts` (+ test) — keeps the plan and refreshes the lists when it changes.
- `apps/server/src/gateway/gatewayKeyModels.ts` — the probes' key lists follow the kept plan for the connected key.
- `apps/server/src/agentd/agentNotAllowedFailure.ts` (+ test) — the refusal as a failure.
- `docs/user/welcome-page.md` — what Enterprise changes in the LibraOS agents.

Upstream files changed:

- `apps/server/src/orchestration-v2/ProviderEventIngestor.ts` — a failed turn's failure passes through `withAgentNotAllowedFailure` before it is stored (one call). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

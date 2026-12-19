# 901 — Antigravity · LibraOS, Codex as "LibraOS Next" (libraos/cloud#901)

Part of libraos/cloud#900.

- **Antigravity · LibraOS.** Signing in adds `libraosAntigravity`: driver `antigravity`, sign-in `gemini-api-key` with the LibraOS key as `apiKey` (a secret setting, so it goes to the secret store), and `GOOGLE_GEMINI_BASE_URL` = the LibraOS Gateway origin. agy 1.6.1 then sends `POST /v1beta/models/{model}:streamGenerateContent` with `x-goog-api-key` to that base, with or without `modelProvider` in any `settings.json`. So we add no extra HOME: the driver's own per-instance Gemini profile is enough, and `~/.gemini` and the user's own instance stay as they are. A key connected before this change gets the agent once at start (marker file); if the user removes it, it stays removed. Custom gateways get no Antigravity.
- **Originator.** Codex whose launch sends it to the LibraOS Gateway origin uses the name "LibraOS Next" (`CODEX_INTERNAL_ORIGINATOR_OVERRIDE` and `clientInfo`). Any other Codex launch, including the user's own ChatGPT sign-in, keeps "T3 Code", so its model list does not change.
- **Refusals.** agy shows a Console body that is not in Google's shape as `Error 0, Message: …, Status: ,`. The Antigravity turn outcome now reads this, so `agent_not_allowed` gets the message from #903 on Antigravity · LibraOS too. `next_only` is not a refusal any more (owner decision on #900), so nothing handles it.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosGateway.ts` — `libraosAntigravity` in the LibraOS Gateway instance ids.
- `apps/server/src/gateway/gatewaySetup.ts` (+ test) — the Antigravity instance.
- `apps/server/src/gateway/LibraosGateway.ts` (+ test) — the one-time backfill for keys connected earlier.
- `apps/server/src/agentd/agentNotAllowedFailure.test.ts` — Antigravity's refusal as agy words it.
- `apps/server/src/serverSettings.test.ts` — the key stays out of the settings file and out of client settings.
- `docs/user/welcome-page.md`, `docs/user/providers-antigravity.md` — Antigravity · LibraOS.

Upstream files changed:

- `apps/server/src/provider/codexLaunchArgs.ts` — `codexLaunchBaseUrl`: the base URL of the launch's selected model provider.
- `apps/server/src/provider/CodexProvider.ts` (+ test) — `codexClientName` picks "LibraOS Next" for the LibraOS Gateway; the environment and initialize params use it.
- `apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts` — passes the resolved launch args to the environment and initialize.
- `apps/server/src/textGeneration/CodexTextGeneration.ts` — passes launch args to the environment.
- `apps/server/src/provider/acp/AntigravityTurnOutcome.ts` (+ test) — reads agy's `Error 0 … Status: ,` form.

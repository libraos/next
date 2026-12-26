# 901 — Antigravity · LibraOS, Codex as "LibraOS Next" (libraos/cloud#901)

Part of libraos/cloud#900.

- **Antigravity · LibraOS.** Signing in adds `libraosAntigravity`: driver `antigravity`, sign-in `gemini-api-key` with the LibraOS key as `apiKey` (a secret setting, so it goes to the secret store), and `GOOGLE_GEMINI_BASE_URL` = the LibraOS Gateway origin. agy 1.6.1 then sends `POST /v1beta/models/{model}:streamGenerateContent` with `x-goog-api-key` to that base, with or without `modelProvider` in any `settings.json`. So we add no extra HOME: the driver's own per-instance Gemini profile is enough, and `~/.gemini` and the user's own instance stay as they are. A key connected before this change gets the agent once at start (marker file); if the user removes it, it stays removed. Custom gateways get no Antigravity. A managed policy gets only the Gateway agents whose drivers it allows (sign-in, Pi's first-run default and both backfills skip the rest), so an Antigravity-only, Codex-only or Pi-only host still signs in; the sign-in fails, saying so, only when the policy allows none of them. Because this agent holds the key itself, a replaced key (team switch, device sign-in) reaches it at once, even while the Gateway's model list is unknown; if that write fails the agent is turned off. The driver refuses to launch a LibraOS key (this instance, or any `lk_` key) unless `GOOGLE_GEMINI_BASE_URL` is the LibraOS Gateway, so a policy that strips the variable cannot send the key to Google.
- **Catalog.** Antigravity · LibraOS is a Gateway agent by identity (account, billing, refusals) but lists agy's own catalog, so `listsGatewayCatalog` (contracts) leaves it out of the "a missing model was taken away" rule: its cached models survive a restart and mobile accepts its `antigravity-default` alias.
- **Originator.** Codex whose launch sends it to the LibraOS Gateway origin uses the name "LibraOS Next" (`CODEX_INTERNAL_ORIGINATOR_OVERRIDE` and `clientInfo`). Any other Codex launch, including the user's own ChatGPT sign-in, keeps "T3 Code", so its model list does not change. An inherited `CODEX_INTERNAL_ORIGINATOR_OVERRIDE` still wins elsewhere, never over the Gateway launch's name.
- **Refusals.** agy shows a Console body that is not in Google's shape as `Error 0, Message: …, Status: ,`. The Antigravity turn outcome now reads this, so `agent_not_allowed` gets the message from #903 on Antigravity · LibraOS too. `next_only` is not a refusal any more (owner decision on #900), so nothing handles it.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosGateway.ts` — `libraosAntigravity` in the LibraOS Gateway instance ids.
- `apps/server/src/gateway/gatewaySetup.ts` (+ test) — the Antigravity instance.
- `apps/server/src/gateway/LibraosGateway.ts` (+ test) — the one-time backfill for keys connected earlier, and the policy's allowed drivers for every agent a sign-in adds.
- `apps/server/src/agentd/agentNotAllowedFailure.test.ts` — Antigravity's refusal as agy words it.
- `apps/server/src/serverSettings.test.ts` — the key stays out of the settings file and out of client settings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/welcome-page.md`, `docs/user/providers-antigravity.md` — Antigravity · LibraOS. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Upstream files changed:

- `apps/server/src/provider/codexLaunchArgs.ts` — `codexLaunchBaseUrl`: the base URL of the launch's selected model provider.
- `apps/server/src/provider/CodexProvider.ts` (+ test) — `codexClientName` picks "LibraOS Next" for the LibraOS Gateway; the environment and initialize params use it. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts` — passes the resolved launch args to the environment and initialize. Paths moved to `apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts` in [the December 20 sync](sync-2026-12-20.md).
- `apps/server/src/textGeneration/CodexTextGeneration.ts` — passes launch args to the environment. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/provider/acp/AntigravityTurnOutcome.ts` (+ test) — reads agy's `Error 0 … Status: ,` form; numeric statuses such as `502 Bad Gateway` still match first. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/customGateway.ts` — `listsGatewayCatalog`: a Gateway agent whose models are the Gateway's list.
- `apps/server/src/provider/providerStatusCache.ts`, `apps/server/src/provider/ProviderRegistry.ts` (+ tests) — use `listsGatewayCatalog`, so Antigravity · LibraOS keeps its discovered models. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/lib/modelOptions.ts` (+ test) — the same, so its default alias stays selectable. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/provider/antigravityAuthSupport.ts` (+ test), `apps/server/src/provider/Drivers/AntigravityDriver.ts` — a LibraOS key goes only to the LibraOS Gateway. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

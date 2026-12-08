# 1827 — Claude Code sends LibraOS Gateway the signed-in model key

After a LibraOS sign-in the device holds two LibraOS keys: the model key LibraOS Next connects, and a Cloud Workers key (audience `agentd_job_api`) that the Gateway refuses on `/v1` with 403 `key_audience_not_allowed`. Claude Code reads a key from its settings files' `env` before its process env, and sends `ANTHROPIC_AUTH_TOKEN` as a Bearer beside `ANTHROPIC_API_KEY`. So a key from `~/.claude/settings.json`, the host's environment or an instance's variables could win over the Gateway agent's model key. The status check then showed "No models", and Refresh did not help. Now, while a LibraOS key is connected, any Claude Code process whose endpoint is LibraOS Gateway sends that key. That covers the status check, chat launches and text generation. The key is read each time, so a device already in this state recovers on its next Refresh or start, without signing in again. Another endpoint, or a device with no key connected, keeps the key Claude reads itself.

How a launch is made to send it: the process env gets the key as `ANTHROPIC_API_KEY` and loses `ANTHROPIC_AUTH_TOKEN`. When one of Claude's settings files (launch-argument `--settings`, local, project, user) names another key, flag-settings env (`ANTHROPIC_AUTH_TOKEN: ""`, `ANTHROPIC_API_KEY: <key>`) also overrides it, because flag settings outrank those files. Checked against Claude Code 2.1.326 with a local endpoint that records headers. Chats pass flag settings on the command line, as the SDK does, so the key is put there only in that case. Text generation writes those settings to its temporary settings file instead. Managed (policy) settings still outrank flag settings.

Providers: the Gateway's Codex, opencode and Pi agents read the key from their instance's own variable, and none of them has a settings layer above its process env, so they need no change. Pi behaves as before. A Codex or opencode configured by hand at the Gateway still sends its own key.

Ours: `apps/server/src/gateway/claudeGatewayKey.ts` (which key Claude sends, and what makes a launch send it) and its test. `apps/server/src/gateway/gatewayKeyModels.ts`: `makeConnectedGatewayKey` reads the connected key at each use. The status check, launches and text generation read it only when Claude's endpoint is the Gateway, so another endpoint never touches the secret store.

## Upstream files changed

- `apps/server/src/provider/ClaudeProvider.ts` — The status check takes the connected key and asks the Gateway with the key `claudeEndpointKey` picks.
- `apps/server/src/provider/Drivers/ClaudeDriver.ts` — Reads the connected key at each probe and launch, for the status check, the adapter and text generation.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts` — `connectedGatewayKey` option. A launch at the Gateway sends that key (process env, plus flag-settings env when a settings file names another key). `resolveClaudeEnv` takes the environment it falls back to.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.test.ts` — The launch cases, with a harness option for the key.
- `apps/server/src/textGeneration/ClaudeTextGeneration.ts` — The same for text generation. An override that carries the key goes in the temporary settings file, not on the command line.
- `apps/server/src/textGeneration/ClaudeTextGeneration.test.ts` — That case.
- `apps/server/src/textGeneration/testing/ClaudeTextGeneration.fixture.mjs` — Logs the key variables the fake CLI got.
- `apps/server/src/provider/ProviderRegistry.test.ts` — The status check of a signed-in Gateway Claude whose settings name the Cloud Workers key.
- `docs/user/providers-claude.md` — A Claude instance at LibraOS Gateway sends the connected key.

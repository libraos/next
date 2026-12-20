# 1848 — Claude Code gateway key: follow-ups from the #1827 review

The model picker and Claude's capability probe now take the same key decision as chat (`readClaudeKeySettings` and `withClaudeLaunchKey`). Before, the picker read Claude's user and managed settings with another reader and asked the Gateway with the connected key even where managed settings name their own key or a `--settings` flag names another one. A key that allows fewer models than the one chat sends could then show a row chat refuses. The probe launched with its old credentials, so with Gateway model discovery on it could ask with the Cloud Workers token.

- Picker: the instance's `--setting-sources` and `--settings`, its Claude home, user and managed files. Project and local files vary by thread, so the instance-wide list does not read them. Where the settings cannot be read (a policy helper, endpoint or key in `remote-settings.json`), chat sends the Gateway no key of this app's, so the picker asks with none and lists no models.
- Probe (machine, usage and workspace): the launch key in its env, and flag settings that carry it in a private temporary file kept until the probe process ends, never inline on the command line.
- Sign-in no longer stores `ANTHROPIC_API_KEY` on the LibraOS Gateway Claude agent; launches read the connected key each time, and a sign-out removes it. An agent an older build signed in loses the copy at its next model refresh, only while its `ANTHROPIC_BASE_URL` is still the Gateway. Custom gateways keep their Claude key: the connected-key rule is LibraOS Gateway's alone. Codex, opencode and Pi keep theirs: they have no settings layer above their env, and terminals are never given secret values.
- A new key: with no key on the Claude agent, a new key with the same models left its config equal, so the registry kept it and a running Claude process went on sending the old key. `connect` now signals a replaced key and `gatewayKeyRestart.ts` rebuilds the Gateway Claude instance, which ends its sessions (the adapter is retired) and probes again; the next turn launches with the new key. A sign-out removes the instance, which ends them the same way.
- Upstream resolvers: kept the mirror in `claudeGatewayKey.ts`. The SDK's `resolveSettings` reads the managed tier (already used) but cannot take an instance's Claude home, flag settings or the worktree local-settings directory, so it cannot replace the user/project/local read yet.

## Upstream files changed

- `apps/server/src/provider/ClaudeProvider.ts` — The picker's endpoint key comes from `readClaudeKeySettings`/`withClaudeLaunchKey`; the capability probe takes the connected key and writes flag settings that carry it to a private file.
- `apps/server/src/provider/Drivers/ClaudeDriver.ts` — Passes the connected key to the machine, usage and workspace probes.
- `apps/server/src/provider/ClaudeCapabilitiesProbe.test.ts` — The probe's launch key, its private settings file, and another endpoint.
- `apps/server/src/provider/ProviderRegistry.test.ts` — The picker asks with a `--settings` key, honours `--setting-sources`, and fails closed on cached server-managed settings.
- `apps/server/src/server.ts` — Adds `GatewayKeyRestart.layer`, which rebuilds the Gateway Claude instance when the connected key is replaced.
- `apps/server/src/provider/ProviderInstanceRegistry.test.ts` — A rebuild of an unchanged config retires the adapter.
- `docs/user/providers-claude.md` — A LibraOS Gateway section, out from under OpenRouter.

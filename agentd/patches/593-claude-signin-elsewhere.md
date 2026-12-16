# Claude: a sign-in saved to the default directory is named (#593)

- `apps/server/src/provider/Drivers/ClaudeHome.ts` — `findDefaultClaudeSignIn` looks for an `oauthAccount` in `~/.claude.json` (presence only, no credential read) and `claudeSignedInElsewhereMessage` says which directory the provider reads.
- `apps/server/src/provider/ClaudeProvider.ts` — a signed-out instance with its own Claude home adds that message when a terminal `claude auth login` went to the default home instead.
- `apps/server/src/provider/ProviderRegistry.test.ts` — test for the message.

Not verified on Windows: there `~/.claude.json` is `%USERPROFILE%\.claude.json`, which `HostProcess.HomeDirectory` names the same way, but no Windows machine ran it.

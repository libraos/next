# 593 — Claude sign-in offers a code when the localhost callback stalls

When the browser runs on the server's machine (macOS/Linux), Claude Code's sign-in waits for claude.ai to redirect to the CLI's localhost listener. A firewall, proxy or antivirus can block that redirect, and the sign-in then sat waiting until the 5-minute expiry. Now, after 90 seconds without the callback, the flow switches to the link the CLI printed (claude.ai's code page), shows the code field, and says the browser step may be blocked by a firewall, proxy or antivirus. The CLI still listens for the callback, so whichever finishes first wins. Windows and remote clients already used the code page from the start.

Providers: only Claude Code's sign-in has a same-machine callback with no code fallback. Codex already accepts a pasted localhost URL; other providers are unchanged.

Not verified on a real machine with a blocked callback; covered by a test with a fake CLI.

## Upstream files changed

- `apps/server/src/provider/ClaudeAuth.ts` — After a stall timeout, a same-machine sign-in switches to the printed code page with a hint and the code field.
- `apps/server/src/provider/ClaudeAuth.test.ts` — Case for the stalled callback.
- `packages/provider-core/src/server/providerAuthFlow.ts` — `setInteraction` takes an optional message shown while waiting.
- `apps/web/src/components/settings/ProviderAuthenticationSection.tsx` — Shows a provider's own waiting message (mobile clients already did).

# 593 — Claude sign-in offers a code when the localhost callback stalls

When the browser runs on the server's machine (macOS/Linux), Claude Code's sign-in waits for claude.ai to redirect to the CLI's localhost listener. A firewall, proxy or antivirus can block that redirect, and the sign-in then sat waiting until the 5-minute expiry. Now, after 90 seconds without the callback, the flow says the browser step may be blocked by a firewall, proxy or antivirus, and switches to the link the CLI printed (claude.ai's code page) with the code field. If the CLI has printed no such link yet, the warning shows alone and the code field follows once it does. The CLI still listens for the callback, so whichever finishes first wins. Windows, remote clients and a CLI whose own link is a code page already take a code from the start.

Providers: only Claude Code's sign-in has a same-machine localhost callback with no way to finish by hand. Codex already accepts a pasted localhost URL; other providers are unchanged.

Not verified on a real machine with a blocked callback; covered by a test with a fake CLI.

## Upstream files changed

- `apps/server/src/provider/ClaudeAuth.ts` — After a stall timeout, a sign-in waiting for the localhost callback shows the warning, then the printed code page and the code field.
- `apps/server/src/provider/ClaudeAuth.test.ts` — Case for the stalled callback.
- `packages/contracts/src/providerSetup.ts` — The generic waiting message is a shared constant, so the web app does not repeat its text.
- `packages/provider-core/src/server/providerAuthFlow.ts` — `setInteraction` takes an optional message shown while waiting.
- `apps/web/src/components/settings/ProviderAuthenticationSection.tsx` — Shows a provider's own waiting message (mobile clients already did).

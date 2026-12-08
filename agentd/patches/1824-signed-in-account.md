# 1824 — The LibraOS card says which account is signed in, and Switch account

A connected user could not see which LibraOS account the app used: only the connect screen, reachable from the card's Reconnect after a refusal, said "Signed in as". The Settings → Providers LibraOS card now opens with **Signed in as {email}** (with " · {workspace}" when the workspace is not just the email), **Signed in as {email} · member of {owner}'s team** for a team member, or **Connected with an API key** for a pasted key. Signed out, or with a key the Gateway rejects, it names no account.

**Switch account** sits on the card for owners and members. After a confirmation that approval uses the account signed in to LibraOS Console in the browser, it runs the connect screen's Disconnect and then the card's Sign in. A key a sign-in made is revoked in LibraOS first, which takes its own approval in the browser: the session token that made it was never kept. While that approval waits, the card shows its code with Continue in browser and Cancel. A pasted key is only removed here. Both steps say they are switching, so the sign-in that follows makes the Gateway agents again with the settings the user gave them: names, colors, on/off, their own variables (secrets with their values) and config, and opencode's inline config; the Gateway's key, address and models are the new account's. A plain Disconnect still removes all of it. Whatever the revoke answered (revoked, or only removed here) shows as a toast, since the new sign-in clears the server's notice. The sign-in's waiting view now also says that approval uses the browser's Console account.

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/libraosAccount.logic.ts` (+ test) — `libraosSignedInAs`: API key, owner (workspace only when it adds something) or member with the team's owner.
- `apps/web/src/components/agentd/useLibraosSwitchAccount.ts` — Switch account: revoke sign-in (or local disconnect for a pasted key), both marked `switching`, then the sign-in; follows a revoke already waiting.
- `apps/web/src/components/agentd/LibraosAccountCard.tsx` (+ browser test) — The account line, Switch account with its confirmation, the revoke's waiting state.
- `apps/web/src/components/agentd/LibraosSignIn.tsx` — The waiting view's line on which account approves.
- `apps/server/src/gateway/piGatewayAgent.ts`, `gatewaySetup.ts`, `LibraosGateway.ts` (+ tests) — Disconnecting LibraOS (Switch account's first step) removes only what the server wrote in Pi's agent directory: `models.json`, and `settings.json` while it holds just the gateway's default. Pi takes that directory as its user's, so its `sessions/` (the Pi · LibraOS threads still resume, roll back and fork after the new sign-in) and the skills, extensions, prompts and settings made there stay. An agent directory that is a link to one moved elsewhere loses only the link, as before: its files are the user's. A `switching` revoke or disconnect keeps the Gateway agents as the user set them (each secret as its value, since settings drop an agent's stored secrets with it) in the server's memory; the next connect merges them into the agents it makes (`withUserAgentSettings`) and forgets them.
- `packages/contracts/src/libraosGateway.ts` — Optional `switching` on the sign-in start input and the new disconnect input.

Upstream files changed:

- `packages/contracts/src/rpc.ts` — `libraosGateway.disconnect` takes `LibraosGatewayDisconnectInput` instead of an empty payload (older clients send `{}`, which it still accepts).
- `apps/server/src/ws.ts` — The Gateway's disconnect and sign-in start pass `switching` on.
- `apps/web/src/i18n/translations/*.json` — The new strings, translated in every locale.
- `docs/user/welcome-page.md` — Where to see the account, that Switch account asks for two approvals in the browser, and that the LibraOS agents keep their settings.

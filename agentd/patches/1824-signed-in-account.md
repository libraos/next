# 1824 — The LibraOS card says which account is signed in, and Switch account

A connected user could not see which LibraOS account the app used: only the connect screen, reachable from the card's Reconnect after a refusal, said "Signed in as". The Settings → Providers LibraOS card now opens with **Signed in as {email}** (with " · {workspace}" when the workspace is not just the email), **Signed in as {email} · member of {owner}'s team** for a team member, or **Connected with an API key** for a pasted key. Signed out, or with a key the Gateway rejects, it names no account.

**Switch account** sits on the card for owners and members. After a confirmation that approval uses the account signed in to LibraOS Console in the browser, it runs the connect screen's Disconnect and then the card's Sign in. A key a sign-in made is revoked in LibraOS first, which takes its own approval in the browser: the session token that made it was never kept. While that approval waits, the card shows its code with Continue in browser and Cancel. A pasted key is only removed here. Whatever the revoke answered (revoked, or only removed here) shows as a toast, since the new sign-in clears the server's notice. The sign-in's waiting view now also says that approval uses the browser's Console account.

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/libraosAccount.logic.ts` (+ test) — `libraosSignedInAs`: API key, owner (workspace only when it adds something) or member with the team's owner.
- `apps/web/src/components/agentd/useLibraosSwitchAccount.ts` — Switch account: revoke sign-in (or local disconnect for a pasted key), then the sign-in; follows a revoke already waiting.
- `apps/web/src/components/agentd/LibraosAccountCard.tsx` (+ browser test) — The account line, Switch account with its confirmation, the revoke's waiting state.
- `apps/web/src/components/agentd/LibraosSignIn.tsx` — The waiting view's line on which account approves.
- `apps/server/src/gateway/piGatewayAgent.ts`, `gatewaySetup.ts`, `LibraosGateway.ts` (+ tests) — Disconnecting LibraOS (Switch account's first step) removes only what the server wrote in Pi's agent directory: `models.json`, and `settings.json` while it holds just the gateway's default. Pi takes that directory as its user's, so its `sessions/` (the Pi · LibraOS threads still resume, roll back and fork after the new sign-in) and the skills, extensions, prompts and settings made there stay. An agent directory that is a link to one moved elsewhere loses only the link, as before: its files are the user's.

Upstream files changed:

- `apps/web/src/i18n/translations/*.json` — The new strings, translated in every locale.
- `docs/user/welcome-page.md` — Where to see the account, and that Switch account asks for two approvals in the browser.

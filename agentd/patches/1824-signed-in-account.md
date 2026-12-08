# 1824 — The LibraOS card says which account is signed in

A connected user could not see which LibraOS account the app used: only the connect screen, reachable from the card's Reconnect after a refusal, said "Signed in as". The Settings → Providers LibraOS card now opens with **Signed in as {email}** (with " · {workspace}" when the workspace is not just the email), **Signed in as {email} · member of {owner}'s team** for a team member, or **Connected with an API key** for a pasted key, from the stored `LibraosGatewayStatus.account`. Signed out, or with a key the Gateway rejects, it names no account.

Switching accounts stays the connect screen's Disconnect, then Sign in: the connected card says so in one muted line, whose "disconnect" opens that screen. Disconnect is unchanged from main. The sign-in's waiting view now also says that approval uses the browser's Console account. A Switch account button was split out of this change (core#1824).

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/libraosAccount.logic.ts` (+ test) — `libraosSignedInAs`: API key, owner (workspace only when it adds something) or member with the team's owner.
- `apps/web/src/components/agentd/LibraosAccountCard.tsx` (+ browser test) — The account line and the hint to disconnect and sign in again.
- `apps/web/src/components/agentd/LibraosSignIn.tsx` — The waiting view's line on which account approves.

Upstream files changed:

- `apps/web/src/i18n/translations/*.json` — The new strings, translated in every locale.
- `docs/user/welcome-page.md` — Where to see the account, how to use another one, and which account approves.

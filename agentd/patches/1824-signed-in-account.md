# 1824 — The LibraOS card says which account is signed in

A connected user could not see which LibraOS account the app used: only the connect screen, reachable from the card's Reconnect after a refusal, said "Signed in as". The Settings → Providers LibraOS card now opens with **Signed in as {email}** (with " · {workspace}" when the workspace is not just the email), **Signed in as {email} · member of {owner}'s team** for a team member, or **Connected with an API key** for a pasted key, from the stored `LibraosGatewayStatus.account`. Signed out, or with a key the Gateway rejects, it names no account.

The card only shows the account: it gives no guidance on using another one and does not point to Disconnect, sign-out or sign-in, whose behaviour and screens are unchanged from main. A Switch account button and changes to Disconnect were split out of this change (core#1824, core#1847).

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/libraosAccount.logic.ts` (+ test) — `libraosSignedInAs`: API key, owner (workspace only when it adds something) or member with the team's owner.
- `apps/web/src/components/agentd/LibraosAccountCard.tsx` (+ browser test) — The account line.

Upstream files changed:

- `apps/web/src/i18n/translations/*.json` — The new strings, translated in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/welcome-page.md` — Where to see the signed-in account.

# 564 — Agent accounts in the sidebar account menu

Signing out of, or switching, a coding agent's own account was only reachable from each provider's page in Settings → Providers. The sidebar footer's account entry (`SidebarAccountChip`, ours) now lists **Agent accounts**: every on, installed agent that offers in-app sign-in, outside the LibraOS Gateway's agents, with the account it is signed in as or **Sign in** when it needs one. Choosing one opens that agent's provider page, where the existing Account row signs in, changes account (Change account) and signs out. Signed out of LibraOS, the entry opens a menu with **Sign in to LibraOS** and the same list when there are agents to show.

The list is the same for every provider driver: it reads `ServerProvider.auth` and `setup.canAuthenticate`, so Claude Code, Codex, opencode, Pi and any other agent that advertises in-app sign-in appear alike.

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/agentAccounts.logic.ts` (+ test) — Which agents to list and their sign-in state.
- `apps/web/src/components/agentd/SidebarAccountChip.tsx` (+ browser test) — The Agent accounts group.

Upstream files changed:

- `apps/web/src/i18n/translations/*.json` — The new strings, translated in every locale.
- `docs/user/welcome-page.md` — Where to sign out of or switch an agent's account.

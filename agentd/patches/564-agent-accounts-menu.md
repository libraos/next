# 564 — Agent accounts in the sidebar account menu

The sidebar footer's account menu (`SidebarAccountMenu`, ours) lists **Agent accounts**: every on, installed agent that offers in-app sign-in, outside the LibraOS Gateway's agents, with its kind (Codex, Claude, …, numbered as "Codex 2" when a kind has several, never the instance's display name, which can be a typed account name) and a status only — signed in, signed out, sign-in status unknown, or "uses a configured key or endpoint" when its snapshot names an endpoint or an `apiKey`, `bedrock` or `customEndpoint` auth type. Rows are read-only and name no account or email. The group ends with **Manage agent accounts in Settings**, which opens Settings → Providers for that environment; without `AuthProvidersManageScope` Settings is read-only there. The group is left out of the phone-width sidebar, as in the mobile apps. It does not depend on the LibraOS Gateway.

Sign in, sign out and account changes stay in each provider's Settings Account row, unchanged from upstream; which credential source should allow them is a follow-up (next#635 review).

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/agentAccounts.logic.ts` (+ test) — Which agents to list and their status.
- `apps/web/src/components/agentd/SidebarAgentAccounts.tsx` — The Agent accounts group.
- `apps/web/src/components/agentd/SidebarAccountMenu.tsx` (+ browser test) — Holds that group after Machines.

Upstream files changed:

- `apps/web/src/i18n/translations/*.json` — The new strings, translated in every locale.
- `docs/user/welcome-page.md` — What the menu's Agent accounts show and where to change them.

# 564 — Agent accounts in the sidebar account menu

Signing out of, or switching, a coding agent's own account was only reachable from each provider's page in Settings → Providers. The sidebar footer's account menu (`SidebarAccountMenu`, ours) now lists **Agent accounts**: every on, installed agent that offers in-app sign-in, outside the LibraOS Gateway's agents, with the account it is signed in as or **Sign in** when it needs one. A signed-in agent opens a submenu with **Change account** (its provider page's Account row) and **Sign out**, which asks the same question as that row and calls the same `logoutProviderAuth` command. **Sign in**, **Change account** and **Sign out** need `AuthProvidersManageScope`; without it each agent still shows its sign-in status (signed in, sign-in required, or sign-in status unknown) as a disabled row with no actions. The group is left out of the phone-width sidebar, where agent accounts stay in Settings as in the mobile apps. The list does not depend on the LibraOS Gateway: it shows signed in, signed out, and while the Gateway is unread or its check failed.

An agent that runs on a key or endpoint configured outside its sign-in (`auth.type` `apiKey`, `bedrock` or `customEndpoint`, or an `auth.endpoint`, unless the provider says `canLogout: true`) gets no Sign in, Change account or Sign out, here or in its Settings Account row: those change only the CLI's own login, which that credential overrides. Agent emails in the menu are masked as in Settings and left out of the rows' accessible names; **Show emails** under the group reveals them while the menu is open, as each row's accessible description. The rule lives in `@t3tools/client-runtime/agentd/provider-account`, so both mobile apps' Settings offer no sign-in or logout for such an agent either.

The list is the same for every provider driver: it reads `ServerProvider.auth` and `setup.canAuthenticate`, so Claude Code, Codex, opencode, Pi and any other agent that advertises in-app sign-in appear alike.

Ours (no upstream counterpart):

- `packages/client-runtime/src/agentd/providerAccount.ts` (+ `package.json` export) — The account-action rule web and both mobile apps share.
- `apps/web/src/components/agentd/agentAccounts.logic.ts` (+ test) — Which agents to list and their sign-in state.
- `apps/web/src/components/agentd/SidebarAgentAccounts.tsx` — The Agent accounts group.
- `apps/web/src/components/agentd/SidebarAccountMenu.tsx` (+ browser test) — Holds that group after Machines.

Upstream files changed:

- `apps/server/src/provider/CodexProvider.ts` (+ `ProviderRegistry.test.ts`) — An API key Codex's own login stored (no custom endpoint) says `canLogout: true`, since `account/logout` clears it, whatever `OPENAI_API_KEY`/`CODEX_API_KEY` hold; with no login, a custom provider's endpoint is read before the probe reports a missing sign-in.
- `apps/mobile/src/features/settings/SettingsProviderAccountsRouteScreen.tsx`, `apps/mobile-nitro/src/features/settings/ProvidersScreen.tsx` — Sign in and logout follow the shared rule instead of falling back to `setup.canAuthenticate`.
- `apps/server/src/provider/ClaudeProvider.ts` (+ `ProviderRegistry.test.ts`) — A Console login's managed key says `canLogout: true`, so it keeps its sign-out; a configured endpoint or `ANTHROPIC_API_KEY` stays in the snapshot when the account check fails.
- `apps/web/src/components/settings/ProviderAuthenticationSection.tsx` (+ `ProviderSetupSection.browser.test.tsx`) — The Account row uses the same rule: no account actions on a configured key or endpoint.
- `apps/web/src/i18n/translations/*.json` — The new strings, translated in every locale.
- `docs/user/welcome-page.md` — Where to sign out of or switch an agent's account.

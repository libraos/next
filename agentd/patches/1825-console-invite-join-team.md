# 1825 — A LibraOS Team invite pasted into Join a team gets Team guidance; the Engine entry is renamed

A member pasted Console's LibraOS Team invite (`https://console.libraos.com/team/join?token=…`) into **Join a team**, which joins a self-hosted LibraOS Engine team server with a device ticket, and was told the link lacked a device ticket. The screen now recognises a link on the Console origin with path `/team/join` before the ticket parse and says to open it in the browser, then sign in to LibraOS, with **Open in browser** and **Sign in to LibraOS** (the Welcome page's device sign-in). The link is only opened in the browser; nothing sends it to the server. The Linux desktop shows no **Open in browser** and points to the email's link instead, because Electron would hand the token to `xdg-open`, whose arguments other local accounts can read. The screen is renamed **Connect to an Engine team server**, with a line saying it is for self-hosted servers and how a LibraOS Team member joins instead; Settings' entry is **Engine team server** and the Engine page's button **Connect to an Engine team server**. Routes and ids stay as they were.

- `apps/web/src/components/settings/SettingsSidebarNav.tsx` (upstream) — the entry reads Engine team server.
- `apps/web/src/components/onboarding/WelcomePage.import.browser.test.tsx` (upstream) — the no-team-link check follows the rename.
- `apps/web/src/i18n/translations/*.json` (upstream) — the renamed and new copy; zh translated.
- `docs/user/welcome-page.md` (ours) — the Engine team server entry and how to accept a LibraOS team invite.

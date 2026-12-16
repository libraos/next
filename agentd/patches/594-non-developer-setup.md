# 594 — Welcome asks whether you write code (first piece of non-developer setup)

The Welcome page asks "Do you write code in this app?" before anything else. "No" shows only the
LibraOS row and a Connect your apps step; Continue to Connectors finishes setup and opens
Customize → Connectors. "Yes" shows the existing agents and projects page unchanged. Either page
links to the other, and Settings → About → Welcome page reopens it. The answer is kept in this
device's local storage, like the Welcome page's project picks; a Set up link for an agent or a
project import shortcut skips the question and opens the coding page.

- `apps/web/src/components/onboarding/WelcomePage.tsx` — Ask the question first, show the chat-only setup for "No", and add the link to switch from the coding page.
- `apps/web/src/components/onboarding/WelcomePage.import.browser.test.tsx` — Pin existing cases to the coding page and cover the question, the chat-only page, and switching.
- `apps/web/src/onboarding/welcomeState.ts` — Store the answer.
- `apps/web/src/components/settings/SettingsPanels.tsx` — Say the Welcome page also switches between the two setups.
- `apps/web/src/components/settings/settingsSearch.ts` — Find the Welcome page by "write code" and "connectors".
- `apps/web/src/i18n/translations/*.json` — New strings, translated.
- `docs/user/welcome-page.md` — Describe the question and the chat-only setup.

New file, not upstream: `apps/web/src/components/agentd/WelcomeSetupPath.tsx`.

Still open for #594: a new chat on the bundled Pi with the connected app's tools attached;
hiding developer-only items (projects, Git, workers) and their doctor warnings on the chat path;
explaining a coding-agent or Git need when a non-developer opens such a feature; mobile. Not
verified on Windows: the page itself is web UI with no platform branch, but a clean Windows run
from sign-in to a tool result in chat was not done.

# 594 — Welcome asks for your field (first piece of non-developer setup)

The Welcome page asks "What is your field?" before anything else: Legal, Finance and accounting,
Sales and marketing, Operations, Engineer or developer, Other, or Skip. Engineer or developer shows
the existing agents and projects page unchanged. Every other answer shows only the LibraOS row and
a Connect your apps step; Continue to Connectors finishes setup and opens Customize → Connectors.
Change your field, on either page, asks again; Settings → About → Welcome page reopens it. The
field is kept in this device's local storage, like the Welcome page's project picks. A Set up link
for an agent or a project import shortcut opens the coding page whatever field is saved, and
leaves the saved field as it is. A field picked on the page wins over those shortcuts, and any
field but engineering clears saved project picks so they do not reopen the coding page.

- `apps/web/src/components/onboarding/WelcomePage.tsx` — Ask for the field first, show the plain setup for every field but engineering, and add Change your field to the coding page.
- `apps/web/src/components/onboarding/WelcomePage.import.browser.test.tsx` — Pin existing cases to Engineer and cover the question, each route, changing the field, and the shortcuts over a saved field.
- `apps/web/src/onboarding/welcomeState.ts` — Store the field.
- `apps/web/src/components/settings/SettingsPanels.tsx` — Say the Welcome page also changes your field.
- `apps/web/src/components/settings/settingsSearch.ts` — Find the Welcome page by "field", "role" and "connectors".
- `apps/web/src/i18n/translations/*.json` — New strings, translated.
- `docs/user/welcome-page.md` — Describe the field question and the plain setup.

New file, not upstream: `apps/web/src/components/agentd/WelcomeSetupPath.tsx`. On the plain setup
the LibraOS row (ours, `WelcomeLibraosRow.tsx`) names only the bundled Pi once signed in, never
"Claude Code · LibraOS", and drops the line about agents already in use.

Still open for #594: per-field presets (recommended connectors such as Casebook for Legal, skills
and templates) and the "Based on your role we picked these" list; a field setting in Settings
itself; a new chat on the bundled Pi with the connected app's tools attached; hiding
developer-only items (projects, Git, workers) and their doctor warnings on the plain path;
explaining a coding-agent or Git need when a non-developer opens such a feature; mobile. Not
verified on Windows: the page itself is web UI with no platform branch, but a clean Windows run
from sign-in to a tool result in chat was not done.

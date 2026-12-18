# 567 — Setup steps on the Welcome page

The Welcome page lists setup steps below the agents: connect an agent (required), and optionally choose a default agent, sign in to LibraOS, connect tools, choose skills and allow notifications. Each says what it enables and has a button that does it; optional steps can be skipped and brought back with Undo. A default agent counts once a default model is saved, Connect tools once a connector is switched on, either one for every agent or one in an agent's own configuration as Customize → Connectors lists it (gateway and managed scopes, and entries with a problem, do not count), and Choose skills once an enabled agent reports an enabled skill that is not one it ships (Codex `system`/`admin` scopes); connectors and skills an agent cannot list have no state to read, so the user can mark them done; LibraOS counts only a connection the Gateway accepts, and notifications only while the system allows them. Choices are kept per computer in local storage. The checklist itself lives in `apps/web/src/components/agentd/WelcomeSetupSteps.tsx` and `setupSteps.logic.ts`.

- `apps/web/src/components/onboarding/WelcomePage.tsx` — Render the setup steps between the API key link and Continue.
- `apps/web/src/components/onboarding/WelcomePage.import.browser.test.tsx` — Cover the steps: only the agent is required, Skip and Undo, and a rejected key, blocked notifications or an opened pane leaving the step to do.
- `apps/web/src/i18n/translations/*.json` — The steps' copy, generated and translated.
- `docs/user/welcome-page.md` — Describe the setup steps.

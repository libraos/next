# 5: Product profile

The profile controls what AgentD Desktop and its web UI show, not what a connected environment supports or can execute. Usage, voice, browser, terminal, diffs, and files remain available; native mobile and server capabilities are unchanged.

Windows and Linux use the same UI flags and URL routes; no filesystem paths, shell commands, or native code changed. Browser checks ran on Linux, not on Windows.

- `apps/web/src/productProfile.ts` — one switch per area. Everything is on again except `guestLinks` (guests arrive through the hosted relay) and `mobileApp` (its buttons open T3 Code's store listings). The December 20 sync gives the disabled store links a separate build-time flag.
- `apps/web/src/state/environments.ts` — combines the existing sidebar availability checks with the profile, without touching shared sidebar code or changing server capabilities. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/CommandPalette.tsx` — filters optional navigation and related thread actions, including Share with guest (`guestLinks`), without replacing existing permission checks. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/CommandPalette.composition.browser.test.tsx` — checks that a capable environment does not expose hidden actions and Usage stays available. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/DraftHeroHeadline.tsx` — uses the normal draft headline when triage is hidden. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/QueuedRunsControl.tsx` — hides the automation settings link while retaining run content. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/QueuedRunsControl.browser.test.tsx` — checks that queued automation content remains visible without the disabled settings link. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ThreadAutomationsPanel.tsx` — skips the automation controls and their queries when scheduled tasks are hidden. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ThreadAutomationsPanel.permissions.browser.test.tsx` — tests existing task permission checks with the feature switched on.
- `apps/web/src/components/chat/TimelineUserMessageRow.tsx` — hides the automation settings link without changing message history. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/onboarding/WelcomePage.tsx` — keeps fork gateway/team onboarding and hides mobile promotion; retains upstream's deferred Find my projects scan. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/onboarding/WelcomePage.import.browser.test.tsx` — checks the explicit project scan/selection flow and fork onboarding with hidden mobile promotion. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/ConnectionsSettings.tsx` — hides pull request routing settings while keeping environment connections. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/LabsSettingsPanel.tsx` — hides guest sharing controls (`guestLinks`), the Workflows switches (`workflows`) and Agent feedback (`agentFeedback`). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/ScheduledTasksSettings.tsx` — keeps webhook delivery status but hides its settings link when Sharing & access is off. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/SettingsPanels.tsx` — hides the mobile app promotion and pull request panel settings while retaining diff settings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/SourceControlSettings.tsx` — hides issue tracker connections without hiding Git and source control providers. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/settingsSearch.ts` — keeps Settings navigation, search, and palette results in sync with the profile. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/settingsSearch.test.ts` — checks default navigation and search without the hidden areas. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/lib/openPullRequestLink.ts` — leaves links that would require the standalone pull requests page to the normal link handler when the page is off. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/routes/_chat.issues.tsx` — redirects disabled Issues visits to chat.
- `apps/web/src/routes/_chat.pull-requests.tsx` — redirects disabled Pull requests visits to chat.
- `apps/web/src/routes/_chat.settings.access.tsx` — redirects disabled Sharing & access visits to chat.
- `apps/web/src/routes/_chat.settings.scheduled-tasks.tsx` — redirects disabled Scheduled tasks visits to chat.
- `apps/web/src/routes/_chat.workflows.tsx` — redirects disabled Workflows visits to chat. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/workflows/useWorkflowEnvironmentIds.ts` — no environment offers workflows while the profile hides them, so the command palette has no Open workflows.
- `apps/web/src/components/ChatView.tsx` — a workflow step thread does not link back to its run while workflows are hidden. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/agentd/productProfile.ts` (new) — the phone's switches for workflows and agent feedback, both on.
- `apps/mobile/src/Stack.tsx` — the workflow run screen has no deep link while workflows are hidden (its tab is already off the tab bar upstream). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/settings/ThreadSettingsSections.tsx` — hides the Agent feedback section. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

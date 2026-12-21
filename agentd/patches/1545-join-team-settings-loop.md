# 1545 — Closing Settings after Join a team no longer loops

Settings' **Join a team** opens `/welcome?screen=team&from=<settings path>`, an ordinary route, so the return-location tracker recorded it as the page Settings closes onto. After **Back** (or **Done**) to Settings, closing Settings reopened Join a team, and the person went around between the two pages. The tracker now skips Join a team when its `from` is an app modal page. Settings closes onto the page it was opened over, and steps back in history past the Join a team entry. Join a team opened without `from` (the Engine page, first run) is still recorded, as before.

- `apps/web/src/components/sidebar/mainAppLocation.ts` (upstream) — don't record Join a team opened from Settings as the modal or main-app return location. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/sidebar/mainAppLocation.browser.test.tsx` (upstream) — the loop with its history entries, and Join a team without `from` still recorded. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/onboarding/JoinTeamScreen.browser.test.tsx` (ours) — Back and Done from Settings, then closing Settings, land on the thread underneath.

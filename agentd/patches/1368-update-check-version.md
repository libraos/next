# 1368: The app notices a new release sooner and names it on the Download button

0.5.2 was published three hours after a 0.5.1 app started, and the Version row kept saying
"Up to Date" until it was clicked: the updater checked 15 seconds after launch and then every
4 hours. It now polls every hour, and also checks when Settings opens or an app window gains
focus, if its last check is 30 minutes old or more. Those extra checks never run while a check
is under way or an update is downloading or downloaded; the slot is claimed before the check
starts, so a burst of focus events starts one check at most. The Version row's button reads
"Download 0.5.2" / "Install 0.5.2" and its description "Version 0.5.2 is available."

## Upstream files changed

- `apps/desktop/src/updates/DesktopUpdates.ts`: 1-hour poll, `checkIfStale` beside `check`, the last check's time, and `checkOnWindowFocus`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/desktop/src/updates/updateMachine.ts`: `isStaleUpdateCheckDue`, the throttle rule.
- `apps/desktop/src/updates/updateMachine.test.ts`, `DesktopUpdates.test.ts`: the throttle, the focus listener and the hourly poll. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/desktop/src/app/DesktopApp.ts`: starts `checkOnWindowFocus` after the updater is configured. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/desktop/src/app/DesktopApp.test.ts`, `apps/desktop/src/window/DesktopApplicationMenu.test.ts`: stubs for the new listener and method. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/desktop/src/ipc/methods/updates.ts`, `apps/desktop/src/preload.ts`, `packages/contracts/src/ipc.ts`: `checkForUpdate({ ifStale: true })`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/routes/_chat.settings.tsx`: calls our `useStaleDesktopUpdateCheck` when Settings opens. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/desktopUpdate.logic.ts` and its test: the versioned button label and description. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/SettingsPanels.tsx`: the Version row uses them. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json`: "Download {version}" and "Version {version} is available.", translated. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/updating.md`, `docs/user/install.md`: the new check cadence.

Ours: `apps/web/src/components/agentd/useStaleDesktopUpdateCheck.ts`.

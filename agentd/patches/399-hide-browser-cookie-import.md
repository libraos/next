# 399: Hide the browser cookie import

The desktop app could copy the whole cookie store of a Chrome, Safari, Firefox, Zen or Helium profile into its in-app browser (Settings → Browser → Add profile → Import from), reading Chromium's cookie key from the OS keyring. Agents drive that browser through the preview MCP tools, so every imported sign-in was theirs too. Our builds read no other app's login files ([UPSTREAM.md](../UPSTREAM.md)). The import is hidden behind the product profile, not deleted, so upstream's code under `apps/desktop/src/preview/BrowserImport/` and the wizard still merge cleanly.

If it comes back: one chosen site at a time, saying that agents in that profile can use the sign-in.

- `apps/desktop/src/agentd/productProfile.ts` (new) — the desktop's profile: `browserCookieImport: false`.
- `apps/desktop/src/ipc/DesktopIpcHandlers.ts` — registers `desktop:preview-import-sources` and `desktop:preview-import-cookies` only when the profile allows the import, so the renderer cannot start it. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/desktop/src/ipc/DesktopIpcHandlers.test.ts` (new) — the two channels are not registered; other preview channels are. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/productProfile.ts` — `browserCookieImport: false`. The December 20 sync gives the disabled store links a separate build-time flag.
- `apps/web/src/components/settings/IntegrationsSettings.tsx` — Add profile has no Import from group and does not list browsers while the profile hides the import. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/IntegrationsSettings.browser.test.tsx` — Add profile offers Blank profile and no Import from.
- `docs/user/browser-import.md` — removed.
- `docs/README.md`, `docs/user/README.md` — links to it removed.
- `docs/user/browser.md` — the import sentence replaced by one saying agents in a profile can use its sign-ins. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

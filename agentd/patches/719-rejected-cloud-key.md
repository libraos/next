# A rejected Cloud Workers key shows as rejected, and signing in replaces it

When the Job API refuses this machine's installed Cloud Workers account key (Engine's balance read answers `401 unknown key`, or Console's `invalid_account_key`), cloud setup now reads as `problem: "setup"` with `keyRejected: true` instead of an unread balance that counted as signed in. Every "signed in" check (`problem !== "setup"`) then counts it as not set up, an older client sees plain "setup", and the server's rule that it never replaces an installed key lets a rejected one be replaced: by the LibraOS sign-in, or by **Replace key** (the same device sign-in as Turn on Cloud Workers). Other 401s, such as a host clock outside the window, are not read as a rejected key. Step 2 of the checklist always says what is missing. The UI changes are in our own files under `apps/web/src/components/agentd/` and `apps/server/src/`.

- `packages/contracts/src/agentd.ts`: Append the optional `keyRejected` to cloud setup.
- `apps/web/src/i18n/translations/de.json`: Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/en.json`: Add the new strings (source catalog). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/es.json`: Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/fr.json`: Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ja.json`: Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ko.json`: Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pl.json`: Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pt-BR.json`: Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ru.json`: Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/sv.json`: Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/zh.json`: Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

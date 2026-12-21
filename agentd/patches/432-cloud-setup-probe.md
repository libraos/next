# 432 Cloud Workers setup on the newest Engine

Engine v0.1.31-rc1 wraps `cloud setup`'s usage over two lines, so the app missed `--key-file` and
told a new machine on the bundled Engine to upgrade. The probe now reads the wrapped form. Upgrade
copy shows only for an Engine that refuses `help cloud` as an unknown command, as every Engine
before `cloud setup` (v0.1.15) does, and that isn't the desktop app's own: for that one, and for a
server from before this change, the app says to update LibraOS Next instead. A probe, Job API
lookup or account read that times out asks for Retry and is not kept, and a configured account
keeps its balance and routing meanwhile. An Engine that answers without the setup form is pointed to
`libraos-core cloud setup` in a terminal.

- `apps/web/src/i18n/translations/de.json` — the terminal setup and update LibraOS Next text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/en.json` — the terminal setup and update LibraOS Next text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/es.json` — the terminal setup and update LibraOS Next text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/fr.json` — the terminal setup and update LibraOS Next text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ja.json` — the terminal setup and update LibraOS Next text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ko.json` — the terminal setup and update LibraOS Next text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pl.json` — the terminal setup and update LibraOS Next text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pt-BR.json` — the terminal setup and update LibraOS Next text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ru.json` — the terminal setup and update LibraOS Next text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/sv.json` — the terminal setup and update LibraOS Next text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/zh.json` — the terminal setup and update LibraOS Next text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

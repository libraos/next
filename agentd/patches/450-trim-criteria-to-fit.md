# 450 Trim oversized criteria in place when the goal has no room

A drafted task whose criteria agentd can't store whole and whose goal has no room for their full text (or a cloud task, which can't read it from a file) had no repair. It now gets Trim to fit, which cuts the longest criteria short in place and says how many; the draft prompt asks for criteria under 1500 characters in total.

- `apps/web/src/i18n/translations/de.json` adds Trim to fit and the trimmed-criteria note, and names the trim in the two dead-end messages. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/en.json` adds Trim to fit and the trimmed-criteria note, and names the trim in the two dead-end messages. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/es.json` adds Trim to fit and the trimmed-criteria note, and names the trim in the two dead-end messages. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/fr.json` adds Trim to fit and the trimmed-criteria note, and names the trim in the two dead-end messages. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ja.json` adds Trim to fit and the trimmed-criteria note, and names the trim in the two dead-end messages. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ko.json` adds Trim to fit and the trimmed-criteria note, and names the trim in the two dead-end messages. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pl.json` adds Trim to fit and the trimmed-criteria note, and names the trim in the two dead-end messages. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pt-BR.json` adds Trim to fit and the trimmed-criteria note, and names the trim in the two dead-end messages. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ru.json` adds Trim to fit and the trimmed-criteria note, and names the trim in the two dead-end messages. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/sv.json` adds Trim to fit and the trimmed-criteria note, and names the trim in the two dead-end messages. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/zh.json` adds Trim to fit and the trimmed-criteria note, and names the trim in the two dead-end messages. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

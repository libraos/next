# 371 — The model picker folds the sources the thread is not using

With a gateway connected the picker lists a group of models per agent and per gateway, and the list grew too long to choose from. With more than two sources, only the thread's own source is open; each other source is one row ("Codex · LibraOS: 12 models") that opens on click and closes again with "Show fewer". Favorites and search are unchanged. With one or two sources (a Claude and a Codex sign-in) the picker is as before. In a row, the source label now gives way before the model's name is cut.

## Upstream files changed

- `apps/web/src/components/chat/ModelPickerContent.tsx` — A source other than the thread's is one fold row once there are more than two sources. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ModelListRow.tsx` — The source label shrinks before the model name. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — Other sources fold to one row, open and close. The December 20 sync supplies a stable environment policy fixture.
- `apps/web/src/i18n/translations/*.json` — "{source}: {count} models" in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

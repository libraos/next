# 457 — The model picker remembers the sources you opened

With more than two sources the picker folds every source but the thread's to one row (#371), and each open started folded again, so switching to a model in another source cost an extra click every time. A source or model family the user opens (or closes) is now remembered per environment in this browser, and the next open of the picker shows it the same way. Search and favorites are unchanged; the thread's own source and family still open by default.

## Upstream files changed

- `apps/web/src/components/chat/ModelPickerContent.tsx` — Expanded sections start from, and toggles write to, the remembered set in `components/agentd/modelPickerExpansion.ts`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — An opened source stays open on the next open and stays closed once closed; the three-source fixture is shared. The December 20 sync supplies a stable environment policy fixture.

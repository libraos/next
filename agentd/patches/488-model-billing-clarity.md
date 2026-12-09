# Model picker: say which models are metered, and what the run modes do

- `apps/web/src/components/chat/ModelListRow.tsx`: a gateway's model (LibraOS Gateway or a custom gateway) gets a Metered badge whose tooltip says it is billed per token, not by a subscription sign-in.
- `apps/web/src/components/chat/ComposerModelEffort.tsx`: Standard, Fast and Ultracode get tooltips that say what each one does and costs.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx`: a gateway's model is marked metered, a sign-in's is not.
- `apps/web/src/i18n/translations/*.json`: the new copy, translated in `zh.json`.

A row's source already names a subscription sign-in ("Claude Code · Claude Team"), but a gateway row only named the gateway ("Codex · LibraOS"), so nothing set metered models apart from included ones. The badge comes from the instance id alone, so it holds for every agent a gateway runs: Claude Code, Codex, opencode and Pi.

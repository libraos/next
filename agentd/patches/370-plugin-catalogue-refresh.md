# 370 — Check plugin catalogues for updates by hand

Customize → Plugins read each catalogue at most once a day, with no way to read it again short of adding the same catalogue a second time. Now:

- **Check for updates** (beside Catalogues, for a client with environment maintain) calls `agentd.pluginsRefresh`, which reads every catalogue now (the official one and each added one, with its token, the GitHub connection or anonymously) through the same `fetchCatalog(..., force)` and returns the listing; the page then asks for the listing again, so the list updates without a restart.
- Each catalogue in the listing has `fetchedAt` (its last good read) and `readFailed` (the latest read failed, so its plugins are from the earlier read). The page shows "Read 5m ago" beside each and, for a failed read with a cached list, "Could not be reached, showing the last list read"; one with no list at all keeps "Could not be reached".
- An install whose pinned commit does not describe the listed id and version reads that catalogue again once (forced, that catalogue only). If the entry it reads pins another commit or version, that one is installed; the same pin again, or a second mismatch, reports the failure as before. Nothing loops.

Ours (no upstream counterpart):

- `packages/contracts/src/agentdPlugins.ts`: `fetchedAt` and `readFailed` on a source's listing.
- `apps/server/src/agentd/AgentdPlugins.ts`: `refresh`, `catalogs(force)` per origin, read time and failure per source, the one re-read on a pin mismatch.
- `apps/server/src/agentd/pluginSources.test.ts`: a fake GitHub whose catalogues can change or go away; refresh over token, connection and anonymous sources and a failed read keeping its list; the re-read on a mismatch for the official and a token source; the exact source listings now carry `fetchedAt`.
- `packages/client-runtime/src/state/agentd.ts`, `apps/web/src/lib/agentdState.ts`: the `refresh` command.
- `apps/web/src/components/agentd/AgentdPluginSources.tsx` (+ `AgentdPagePlugins.browser.test.tsx`): the control, the read time and the failed-read badge.
- `docs/user/plugin-catalogues.md`: how catalogues are read again.

Upstream files:

- `packages/contracts/src/rpc.ts`: `agentd.pluginsRefresh`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/clientRpcPermissions.ts`: it needs environment maintain, as adding a source does, since it makes the server fetch. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts`: it counts as `agentd`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts`: its handler. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json`: the three new strings in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Not done: mobile does not list plugins, so it has no control. Reading every catalogue is sequential, as the listing already was.

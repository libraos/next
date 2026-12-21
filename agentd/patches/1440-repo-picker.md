# 1440 Repository picker for Cloud Workers tasks

With **Run in the cloud** on, the Start dialog's repository line becomes a searchable picker fed by
`libraos-engine cloud repos --json` (core#1435). It starts on the checkout's origin; a chosen
repository is sent as `cloud.project` and replaces the origin in `handoff offer --project`. A list
Engine truncated is searched through Engine with the query. An empty list shows its reason with the
#1416 Connect GitHub step or the Install the App button; "Don't see your repository?" opens the
Console's `settings_url`. The list is read again when Next regains focus. An Engine without
`cloud repos`, or a Cloud that can't list repositories, keeps the checkout's origin line.

Release: no Engine release has `cloud repos` yet (v0.1.30, the latest on 2026-12-02, answers
`unknown command cloud repos`), so the picker shows only once Next bundles an Engine release with
core#1435. The release workflow bundles the latest Engine, so build the first release that should
carry the picker after that Engine is published, or pin it with the `AGENTD_RELEASE` repository
variable. Before shipping, smoke-test that installer's picker against the deployed Console.

New files: `apps/server/src/agentd/agentdCloudRepos.ts`,
`apps/web/src/components/agentd/CloudRepositoryPicker.tsx`.

- `apps/server/src/auth/RpcAuthorization.ts` — the repository list is a read, like the GitHub check. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/auth/RpcAuthorization.test.ts` — verify the list's read scope. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts` — attribute the repository list to AgentD. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts` — route the repository list to the Engine bridge. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/agentd.ts` — the list's wire shape and `cloud.project` on a cloud task.
- `packages/contracts/src/rpc.ts` — register the repository list RPC. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/client-runtime/src/state/agentd.ts` — the list's query atom family.
- `apps/web/src/i18n/translations/*.json` — the picker's text in every language. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/workers.md` — choosing the repository for a cloud task.

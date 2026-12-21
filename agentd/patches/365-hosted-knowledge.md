# 365 — Hosted knowledge base row (#365)

With LibraOS connected, a **Hosted knowledge base** row below the LibraOS card in Settings →
Providers and at the top of Customize → Connectors turns on LibraOS Engine's hosted knowledge base
and turns it off. LibraOS Engine does the work and holds the state: the row reads `doctor --json`
(the `cloud-knowledge` and `runtime` checks) each time and keeps no copy. **Turn on** first runs
`cloud connect --dry-run` and shows its counts, size and key file path, saying it covers the whole
ledger on this computer, every repository; only **Upload and turn on** runs `cloud connect --url
URL --yes` with the address the preview showed. The address is passed only when LibraOS Engine has
none (`needs --url`), typed by the person. Next passes no key: LibraOS Engine sends its own
`[cloud.knowledge]` or `[cloud]` key file, so the key never reaches argv, a prompt, a log or a
thread. **Turn off** runs `cloud disconnect --keep` or `--delete`. The row names why it is
unavailable (not set up, EULA not accepted with `libraos-core init`, Engine too old, a local
Runtime configured, a key missing the scope with a link to Console's API keys page, Engine's own
error) and stays while the base is on even when LibraOS is signed out, so it can be turned off.

Providers: the switch is LibraOS Engine's, not an agent's, so it holds the same for Claude Code,
Codex, opencode and Pi. Each reaches LibraOS Engine's search and ask through the MCP server
`libraos-core connect` registers for it, and those use the hosted copy once it is on. No provider
adapter changes.

Ours (no upstream counterpart):

- `packages/contracts/src/agentdHostedKnowledge.ts` — Status, preview, connect and disconnect shapes and the error reasons.
- `apps/server/src/agentd/HostedKnowledge.ts` (+ test) — The service: status from doctor, refusals before Engine counts anything, Engine's errors as reasons.
- `apps/server/src/agentd/AgentdBridge.ts` — `doctor`, `knowledgeConnect` and `knowledgeDisconnect`.
- `apps/server/src/agentd/agentdCommands.ts` — `cloud connect` and `cloud disconnect` arguments; the workspace address must be https (or http to loopback).
- `packages/client-runtime/src/state/agentd.ts` — The status query and three commands.
- `apps/web/src/lib/agentdState.ts` — `useHostedKnowledge`, `useHostedKnowledgeCommands`.
- `apps/web/src/components/agentd/HostedKnowledgeRow.tsx` (+ browser test) — The row and its Turn on and Turn off dialogs.
- `apps/web/src/components/agentd/CustomizeConnectors.tsx` — The row above the agents' connectors.
- `apps/mobile/src/features/engine/hostedKnowledge.ts` (+ test) — The phone's read-only view: on with documents and size, off, or why it is unavailable.
- `apps/mobile/src/features/engine/EngineRouteScreen.tsx` — A Hosted knowledge base section on the LibraOS Engine screen; turning it on or off stays on the computer.

Upstream files changed:

- `packages/contracts/src/rpc.ts` — The four `agentd.hostedKnowledge*` methods, their RPCs and their entries in `WsRpcGroup`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/index.ts` — Exports the new contracts file. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/clientRpcPermissions.ts` — Preview, connect and disconnect need maintain access. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/auth/RpcAuthorization.ts` — The status needs read access. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts` — The four methods counted under `agentd`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts` — Their handlers. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.test.ts` — A mock of the new service in the test layer. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/server.ts` — The HostedKnowledge layer in the agentd layers. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/ProviderSettingsPanel.tsx` — The row below the LibraOS card. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json` — 38 new strings (`vp run i18n:generate`), English values in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/i18n/translations/*.json` — 10 new phone strings (`vp run i18n:generate`), English values in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/welcome-page.md`, `docs/user/customize.md` — The hosted knowledge base and where it is.

Not done:

- The last upload time: LibraOS Engine reports none (no command shows `cloud_kb_docs.synced`), so the row shows documents and size only.
- Translations: the new web and phone strings carry English in every locale until a translation pass.
- Turning it on or off from a phone: the phone shows the state or why it is unavailable and says to change it on the computer, where the preview of that computer's ledger is shown before anything is uploaded.
- No MCP tool: Next's MCP surface exposes no LibraOS or Cloud settings actions to join, and a tool that turns it on would let an agent upload the whole ledger without the person seeing the preview. Agents already read the state from LibraOS Engine (`doctor`).
- Until LibraOS Engine knows the workspace address on its own (libraos/core#1353), the person types it once; Next does not learn it from the sign-in.

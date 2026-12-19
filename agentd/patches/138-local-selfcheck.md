# 138 — Local self-check: show recurring problems and, with consent, send a report

The app already ran Engine's read-only `selfcheck --local` over its own logs (#425) but no client could reach it. Settings → Maintenance → Diagnostics now has a **Recurring problems** section: a switch (server setting `agentdSelfcheck`, off by default; hidden with `DO_NOT_TRACK`), the problems found, and **Review report**, which shows the exact report text. **Send** passes that text, byte for byte, to `agentd feedback --category bug` with the install's own credential (Engine has no self-check upload yet). The server reads the switch and `DO_NOT_TRACK` itself, refuses any text a report may not hold, and keeps the send times beside its state (`agentd-selfcheck-sent.json`), out of client-patchable settings, so the three-a-day cap holds; a send counts before it goes, so a failed send or retry cannot pass it. The report cap drops to 5000 bytes, Engine's feedback limit, and loses its trailing newline, which Engine trims.

Ours (no upstream counterpart):

- `apps/server/src/agentd/AgentdSelfcheckReports.ts` (+ test) — The view and send service: switch, DO_NOT_TRACK, daily cap, send record.
- `apps/server/src/agentd/localSelfcheck.ts` (+ test) — `readSelfcheckReport` refuses anything but a report this app wrote; times checked; feedback-sized cap.
- `apps/server/src/agentd/AgentdBridge.ts` (+ test), `agentdCommands.ts` — `sendSelfcheckReport` through `agentd feedback`.
- `apps/web/src/components/agentd/AgentdSelfcheck.tsx` — The Diagnostics section.
- `apps/mobile/src/features/engine/EngineSelfcheck.tsx` (+ test) — The same section on a phone, on the computer's LibraOS Engine screen (mobile-nitro has no Engine screen).

Upstream files changed:

- `packages/contracts/src/settings.ts` — `agentdSelfcheck` server setting and patch key.
- `packages/contracts/src/agentd.ts` — Self-check view, send input and result schemas.
- `packages/contracts/src/rpc.ts` — `agentd.selfcheck` and `agentd.selfcheckSend`.
- `packages/contracts/src/clientRpcPermissions.ts` — Send needs environment maintain.
- `packages/client-runtime/src/state/agentd.ts` — Query and command atoms.
- `apps/server/src/auth/RpcAuthorization.ts` — The view needs diagnostics read.
- `apps/server/src/observability/RpcInstrumentation.ts` — Both methods instrumented as agentd.
- `apps/server/src/ws.ts`, `apps/server/src/server.ts` — Handlers and the service layer.
- `apps/server/src/ws.test.ts`, `apps/server/integration/wireTransferBenchmark.integration.test.ts` — Mock the new service.
- `apps/web/src/components/settings/DiagnosticsSettings.tsx` — Mounts the section.
- `apps/web/src/i18n/translations/*.json` — The new strings, translated in every locale.
- `docs/user/diagnostics.md` — Recurring problems and what a report holds.
- `apps/mobile/src/features/engine/EngineRouteScreen.tsx` (+ test) — Mounts the phone section.
- `apps/mobile/vite.config.ts` — The section's test runs under jsdom.
- `apps/mobile/src/i18n/translations/*.json` — The phone strings, translated in every locale.

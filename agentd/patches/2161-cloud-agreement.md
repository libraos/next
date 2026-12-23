# 2161 — A Send to Cloud shows the agreement it needs (libraos/core#2161)

LibraOS Engine opens no workspace before its agreement is accepted on the computer. A person who answered Not now to "Set up LibraOS Engine" got Engine's refusal, with terminal commands in it. Now the Send shows the agreement before a workspace is opened. **Accept and continue** records it and the Send goes on; **Not now** keeps the message, with one line and a button that opens the agreement again. The company gateway and LibraOS Cloud go the same way, and so does a newer version than the accepted one.

What a reader of the code would not guess:

- Accepting runs Engine's `eula --accept SHA256`, never `init`: init also sets up services and agents, and can stop after it recorded the acceptance. Both write the same record (version, digest, method `flag`).
- The digest is of the text the person was shown, so an Engine updated meanwhile refuses it, and its new text is shown.
- It is asked for when Engine's defaults give `eula_not_accepted` as the reason, not when they say none is accepted: an Engine that needs no acceptance says that too. Defaults name one reason only, so an open refused for the agreement asks as well, then opens again.
- Run on offers Cloud while the agreement is all that is missing: Engine says it can't open one then, and hiding Cloud would hide the only way to the agreement. Engine names the agreement before a refused sign-in or an empty budget, so those are read from the credential and the amount left.
- A workspace that is there already needs no acceptance, as Engine's wake asks for none.
- No MCP tool or scheduled task accepts it: only a person's click may. Engine refuses an agent too.
- Not on the phone apps or in a browser: only the desktop app connects a workspace.

Ours (no upstream counterpart):

- `packages/contracts/src/agentd.ts` — the text's digest, and the acceptance's input.
- `apps/server/src/agentd/AgentdBridge.ts` (+ test), `agentdCommands.ts` — the acceptance; Engine's reason for a refusal goes to the log, not to the person.
- `apps/web/src/components/agentd/AgreementView.tsx` — the agreement as the setup dialog shows it, now shared.
- `apps/web/src/components/agentd/CloudAgreement.tsx`, `useRunOnSend.tsx` — the dialog and the line in the composer.
- `apps/web/src/components/agentd/cloudRun.logic.ts` (+ test), `cloudRun.ts` — when it is asked for, and the steps that wait for it.
- `apps/web/src/components/agentd/runOnEntries.ts` (+ browser test) — Cloud in Run on before the agreement is accepted.
- `apps/web/src/components/agentd/AgentdSetupDialog.tsx` — "Chat and Code on this computer work without it."
- `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx` — the flow, in the app.
- `docs/user/workspaces.md`.

Upstream files changed:

- `packages/contracts/src/rpc.ts`, `clientRpcPermissions.ts` (+ `apps/server/src/auth/RpcAuthorization.test.ts`), `packages/client-runtime/src/state/agentd.ts`, `apps/server/src/ws.ts`, `apps/server/src/observability/RpcInstrumentation.ts` — the `agentd.acceptEula` call, for those who may set Engine up.
- `apps/web/src/i18n/translations/*.json` — the new copy, in every language.

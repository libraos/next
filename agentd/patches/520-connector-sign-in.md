# #520 — Connectors: add by URL, detect sign-in, and Connect

- `packages/contracts/src/rpc.ts` — add the `mcpGateway.signIn.watch` stream (#563), and add `agentd.customizeConnectorProbe`, `…ConnectStart`, `…ConnectComplete` and `…Disconnect` next to the other Customize connector methods.
- `packages/contracts/src/clientRpcPermissions.ts` — the four new methods take maintain access, like adding a connector; watching a sign-in by its unguessable attempt id needs only read access, so Connect can watch it too.
- `packages/contracts/src/agentdCustomize.ts` — Connect's start returns `attemptId` and `listening` (#563); `reach` explains how a new session reaches an enabled app connector with a known address.
- `apps/server/src/ws.ts` — route the four methods to `AgentdConnectorsService`, and `mcpGateway.signIn.watch` to `McpSignIn`.
- `apps/server/src/observability/RpcInstrumentation.ts` — count them under `agentd`, and the sign-in watch under `provider`.
- `apps/server/src/mcp/McpClientOAuth.ts` — listen on the attempt’s loopback port, bound its lifetime through interruption and shutdown, serialize grant changes, reject stale or ambiguous callbacks, and stream the outcome (#563). Register with the environment name and end local relays before issuer revocation.
- `apps/server/src/server.ts` — give the MCP sign-in the server environment, for that name.
- `apps/web/src/i18n/translations/*.json` — translate connector copy, the optional Labs setting and sign-in guidance in every web locale.
- `apps/mobile/src/i18n/translations/*.json` — translate sign-in guidance for both mobile clients in every locale.
- `apps/web/src/components/chat/McpSignInDialog.tsx` — watch OAuth completion, explain when the popup closes, and keep the paste field available.
- `apps/web/src/components/chat/McpSignInAction.tsx` — pass the environment, thread and attempt information to the dialog for action log sign-ins.
- `apps/web/src/components/chat/McpSignInCard.tsx` — pass the environment, thread and attempt information to the dialog for thread card sign-ins.
- `apps/mobile/src/features/threads/McpSignInSheet.tsx` — show paste instructions, open or copy the authorization link, and announce attempts and outcomes.
- `apps/mobile-nitro/src/features/thread/McpSignInSheet.tsx` — show the same paste flow and track completion from native thread notices.
- `apps/mobile-nitro/Modules/T3Platform/src/T3Platform.nitro.ts` — expose screen-reader status announcements for Nitro UI.
- `apps/mobile-nitro/Modules/T3Platform/ios/HybridT3Platform.swift` — announce a sign-in status through VoiceOver.
- `apps/mobile-nitro/Modules/T3Platform/android/src/main/java/com/margelo/nitro/app/t3platform/HybridT3Platform.kt` — announce a sign-in status through TalkBack.
- `packages/client-runtime/src/rpc/client.ts` — register the attempt watch with the reconnecting subscription client.
- `packages/client-runtime/src/mcpSignIn.ts` — share the sign-in copy and authorization-address check between clients.
- `packages/client-runtime/src/state/threadCommands.ts` — settle the sign-in watch and update the signed-in thread notice and gateway state.
- `packages/client-runtime/src/state/threadCommands.test.ts` — verify that a watch marks only successful sign-ins and keeps newer notices actionable.
- `packages/client-runtime/src/state/threads.ts` — share the sign-in copy and address check between web and both native clients.
- `apps/web/src/components/settings/LabsSettingsPanel.tsx` — describe routing through LibraOS Next as optional.
- `apps/web/src/components/settings/SettingsSidebarNav.tsx` — make Tools available in settings navigation regardless of Labs.
- `apps/web/src/components/settings/SettingsSidebarNav.composition.browser.test.tsx` — update the navigation fixture for Tools without a Labs gate.
- `apps/web/src/components/settings/ToolsSettingsPanel.tsx` — wire sign-in progress in Tools and remove the obsolete Labs banner.
- `apps/web/src/components/settings/settingsSearch.ts` — index Tools for any environment.
- `apps/web/src/components/settings/settingsSearch.test.ts` — cover the Tools navigation and search entries.
- `apps/web/src/components/settings/toolsSettings.logic.ts` — remove logic for the obsolete Labs banner.
- `apps/web/src/components/settings/useAvailableSettingsSearchItems.ts` — remove the Labs dependency from Tools availability.
- `scripts/scenarios/connector-sign-in-without-labs.e2e.ts` — drive browser completion, decline, failure and retry, and verify the remote and phone paste flow against a local OAuth fixture.
- `apps/server/src/mcp/McpGateway.ts` — with Labs off, `route` still points a server LibraOS Next holds a grant for at the gateway; every other server comes back exactly as configured and is not recorded, so the relay refuses it.
- `apps/server/src/mcp/mcpGatewayPolicy.ts` — `gatewayStillAllows` no longer asks Labs: only granted servers are routed with it off, and the relay still needs the grant and the server's current config.
- `apps/server/src/mcpApps/McpSignIn.ts` — share completion between the listener and paste, keep thread callbacks with their original owner, and serve sign-in progress (#563). List eligible sign-ins in Settings regardless of Labs.
- `packages/contracts/src/provider.ts` — define sign-in progress, including the environment’s sign-in time, and supply the watch parameters and start result fields (#563). Keep the legacy Labs availability reason.
- `packages/provider-acp/src/server/adapter.ts` — the skipped-servers notice no longer says the signed-in ones need Labs.
- `apps/server/src/mcp/McpClientOAuth.test.ts` — cover the fake issuer redirect, callback refusal, cleanup, pending-start and sign-out races, and paste fallback (#563).
- `apps/server/src/mcp/McpGateway.test.ts` — verify routing, unconnected servers, and immediate access teardown.
- `apps/server/src/mcpApps/McpSignIn.test.ts` — cover thread completion through the listener and refusal after a policy change, Settings sign-in with Labs off, and relay teardown on sign-out.
- `apps/server/src/orchestration-v2/Adapters/AcpAdapterV2.test.ts` — update the skipped-servers notice expectation.
- `docs/user/tools.md` — explain sign-in from both entry points and what the optional Labs switch does.

`AgentdConnectorsService` uses `McpClientOAuth` for discovery, dynamic client registration, PKCE and the loopback redirect pasted into `useMcpSignInDialog`. A connector added for "Every agent" shares its Settings → Tools configuration. Connect opens the service's sign-in, and the grant stays in the server's secret store. New agent sessions get `/mcp/up/<name>` and only the session's own bearer. With Labs off, unsigned servers go to agents as configured. With Labs on, thread notices can also sign in to eligible HTTP servers. Sign out and removal end local access and request issuer revocation as #527 describes. Switching a server off stops its relay access and keeps its sign-in available for when the server is switched on again. Customize uses `reach` to explain agent limitations when LibraOS Next supplies the sign-in.

Agents, for a connected server with Labs off: Claude Code and Codex get it at the gateway URL (tests build both configs). opencode gets it the same way, as it gets the user's servers (`session.tools`) whenever LibraOS Next starts its server; not on an opencode server set by URL. ACP agents (Kiro, Antigravity, …) get it, through the stdio bridge for those without HTTP MCP. Pi and Muse Code take none of LibraOS Next's servers yet, so neither connected nor unconnected ones reach them. A connector written into one agent's own configuration has no Connect yet: Claude Code still asks for its sign-in in the thread that first uses it (`mcp_authenticate`), Codex's own login (`mcpServer/oauth/login`) is not wired in, and opencode and Pi connectors are not edited here, with the reason shown as before.

#563: while a sign-in LibraOS Next runs itself is pending, `McpClientOAuth` listens on 127.0.0.1 at a port the system picks (`agentd/mcpSignInCallback.ts`) for GET /callback with that attempt's state, and runs the same completion a paste runs, so whichever comes first finishes it once. It closes on completion, decline, failure, a newer attempt, sign-out, expiry and shutdown. Clients get `attemptId` and `listening` from start and watch `mcpGateway.signIn.watch`. A sign-in an agent runs itself is unchanged: Claude Code's own callback page and Codex's own listener already finish theirs on this machine (each `complete` checks that first); opencode, ACP agents and Pi have no adapter sign-in, so their servers sign in through LibraOS Next or not at all.

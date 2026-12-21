# 2069 — LibraOS models in a Cloud workspace, no silent model fallback (core#2069)

Connecting a Cloud workspace as a machine now also gives its server a LibraOS Gateway key of its own, so the LibraOS Gateway agents exist there with no step of the person's. The key is made with the device sign-in the person already approves when the workspace connects (`POST /v1/gateway-keys`, as this computer's own sign-in makes its key), named "LibraOS Next in workspace NAME" on Console's API keys page. This computer hands it in on stdin (`relay workspace gateway`, a heredoc of the stdin script, as `adopt` hands the host token), keeps only its id in the workspace's record, and restarts the server inside, which adds the agents as it starts. Disconnect and Remove revoke the key with the sign-in's token before signing the workspace out; its id goes only once Console confirms. A key Console refuses to revoke at a Disconnect is named on the workspace's row, with a link to Console's API keys page, since the sign-out that follows ends the sign-in that could. This computer's own key never goes in; a key the person connected inside the workspace is never replaced. A connected workspace whose server lost its key gets a new one on Connect or Wake, with no new sign-in.

A new thread whose chosen model's provider instance the machine lacks keeps that model: the composer no longer picks another provider and its default model in its place. It shows what is missing, how to get it, and Retry (which asks the machine for its providers again), and sends nothing until the instance is there or another model is chosen. A model only remembered from earlier, not chosen for this thread, still gives way to the machine's own default. Run on carries the model the Send went out with to the target as a chosen one.

Ours (no upstream counterpart):

- `apps/server/src/gateway/handedGatewayKey.ts` — keeping a handed key inside, with the markers that tell it from the person's own.
- `apps/server/src/agentd/AgentdWorkspaceSessions.ts`, `workspaceRelay.ts`, `agentdWorkspaceMachine.ts`, `relay/workspaceHostCli.ts`, `relay/workspaceHost.ts`, `relay/testRelay.ts` (+ tests) — make, hand in and revoke the workspace's key. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/gateway/LibraosGateway.ts` (+ test) — a key connected or removed here drops the handed marker.
- `apps/web/src/components/agentd/useMissingProviderBanner.tsx`, `cloudRun.ts`, `useRunOnSend.tsx` — the banner, and the sent model carried through Run on. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/agentd/AgentdWorkspaceMachine.tsx`, `AgentdWorkspaceAccess.tsx` (+ test), `packages/contracts/src/agentd.ts` — `gatewayKeyLeft` on Disconnect's answers and status, and the `gateway_key_left` error with its API keys link.

Upstream files changed:

- `apps/web/src/components/ChatView.logic.ts` (+ test) — `resolveComposerProviderSelection` names a chosen instance the machine lacks and selects no other in its place. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/useComposerProviderModel.ts` — passes whether the draft's model was chosen, and keeps a missing choice's model shown.
- `apps/web/src/components/chat/ChatComposer.tsx` — a missing choice blocks the send with its reason and keeps the model picker instead of "No provider available". See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/ChatView.tsx` — the missing-provider banner in the composer stack; a Run on send waits while the choice is missing; Run on is told the model sent with. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/ChatView.runOnCloud.browser.test.tsx` — a workspace without the chosen provider keeps the model and sends nothing. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json` — the banner's, the send block's and the key left by a Disconnect's copy in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

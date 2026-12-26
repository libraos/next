# 2172: a chat on this computer continues in Cloud

For an account on its company gateway, **Continue in Cloud** moves an existing chat of this computer to the person's cloud workspace. The flow is `apps/web/src/components/agentd/cloudSwitch.ts`: Run on → Cloud's own steps (`cloudRun.ts`), then a link between the two machines, then the thread's existing move. The server's side is `apps/server/src/agentd/WorkspacePeerLink.ts` and `apps/server/src/agentd/relay/peerRelay.ts`.

Upstream files:

- `packages/contracts/src/orchestrationV2.ts`: a waiting or departing move can be `quiet`, with the model it goes on with, so a restart keeps both.
- `packages/contracts/src/rpc.ts`: `threadHandoff.start` takes `quiet`.
- `apps/server/src/peer/handoff/ThreadHandoff.ts`: a quiet move sends that model and no continuation prompt, and waits for a running turn; Git LFS advice goes into the conversation instead of the prompt.
- `apps/server/src/peer/handoff/ThreadHandoff.test.ts`: the quiet move.
- `apps/server/src/peer/PeerLinks.ts`: unlinking also ends the relay key of the link's address.
- `apps/server/src/server.ts`: linked peers are called through the HTTP client that knows relay addresses; the workspace link beside the workspace sessions.
- `apps/web/src/components/BranchToolbar.tsx`: the button in the composer's strip and the thread details.
- `apps/web/src/components/threadActionMenu.logic.ts`: the thread menu's entry, which the command palette lists too.
- `apps/web/src/hooks/useThreadActionMenu.ts`: what that entry does.
- `apps/web/src/hooks/useThreadActionMenu.test.ts`: that entry.
- `apps/web/src/components/Sidebar.tsx`: whether a row's menu has it.
- `apps/web/src/components/CommandPaletteThreadActions.tsx`: its icon in the palette.
- `apps/web/src/contextMenuFallback.ts`: its icon in the browser's menu.
- `apps/web/src/components/chat/ThreadHandoffBanner.tsx`: Try again after a failed Continue in Cloud opens this dialog.
- `apps/web/src/routes/__root.tsx`: the dialog's host.
- `apps/web/test/fakeEnvironment.ts`: tests can say what the server can do.
- `docs/internals/05_remote.md`: a link can go through the relay.
- `apps/web/src/i18n/translations/*.json`: the copy, and the Run on steps it shares that were still English.

What to know before changing it:

- **A workspace has only a relay address** (`*.relay.invalid`), which nothing resolves. The app's relay transport reaches it; the server had only the host side. `peerRelay.ts` gives the server the device side, for workspaces it links to and nothing else.
- **The server's key never leaves it.** The server asks the workspace for a pairing itself (`machine` action `link`), so the renderer never holds the route or the code. Errors carry a reason and no cause, because a cause can hold the device token.
- **One key for each workspace.** It is reused while the workspace admits it, since each new one is one more device and a plan can limit those. At the limit nothing is linked and no other device is removed.
- **A dropped key is kept until the workspace confirms**, marked `revoke`, and tried again with a backoff and after a restart. The workspace's relay host answers `DELETE /.relay/v1/device` inside the device's own session; an older server there does not, so the key waits until it is updated or removed.
- **The gateway decides the agent.** A company gateway can keep Claude, GPT and Gemini models in their own agents and refuses them elsewhere (403). `cloudSwitch.logic.ts` goes by the workspace gateway's `modelAgents`, not by a list in the app.
- **The link has full access**, so the chat keeps its own mode. It is one way: the workspace gets nothing that reaches this computer.

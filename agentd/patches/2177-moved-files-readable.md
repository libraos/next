# 2177: the agent in Cloud can open the files that came along, and an older workspace is updated first

Two findings of a hand test of [2172](2172-continue-in-cloud.md) and [2174](2174-continue-in-cloud.md). Ours: `apps/server/src/agentd/historyFiles.ts`, `apps/server/src/agentd/relay/workspaceUpdate.ts` and `apps/web/src/components/agentd/cloudServer.ts`, each with what to know at its top.

Upstream files:

- `packages/contracts/src/orchestrationV2.ts`: a handoff's history keeps which files its messages had.
- `packages/contracts/src/environment.ts`, `apps/server/src/environment/ServerEnvironment.ts`: `threadImportFiles`, a server that takes a moved chat's files and tells its agents where they are.
- `packages/contracts/src/rpc.ts`: `threadHandoff.stays` says whether the chat has files that go along.
- `apps/server/src/orchestration-v2/ContextHandoffService.ts`: records those files with the history.
- `apps/server/src/orchestration-v2/ContextHandoffService.test.ts`: the same, for a later provider switch.
- `apps/server/src/orchestration-v2/ContextHandoffDelivery.ts`: `describeFiles` adds where they are to what the agent reads, inside its budget.
- `apps/server/src/orchestration-v2/ProviderTurnStartService.ts`: gives it the server's attachments folder, and sends the moved images along with Antigravity's first message.
- `apps/server/src/orchestration-v2/Adapters/AntigravityAdapter.ts` (+ test): reading a file sent to the chat asks nothing in Auto.
- `packages/provider-opencode/src/server/adapter.ts`, `packages/provider-opencode/src/server/v2/adapter.ts` (+ tests, `OpenCode2Adapter.testkit.ts`): the same in every mode but Full access, which never asked.
- `packages/provider-pi/src/server/mcpExtensionSource.test.ts`: Pi reads outside the folder in every mode.
- `apps/server/src/peer/handoff/ThreadHandoff.ts` (+ test): `files` in `stays`; the move's test runs for each agent.
- `apps/server/testkit/CapturingCodexAdapter.ts`: can take history as Codex does.
- `apps/server/testkit/ProviderReplayHarness.ts`: a test can say where the files are.
- `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx`, `apps/web/src/i18n/translations/*.json`: the flows and the copy.
- `docs/user/workspaces.md`, `docs/user/portable-handoffs.md`: both, for the person.

What to know before changing it:

- **History is text only.** An imported message has no run, so `missedAttachments` never saw its files. The paths go into the handoff's context, not into the messages: a message can be cut for space, and its files must still be found.
- **Antigravity gets images, not only paths.** It reads files through this server, which serves text only, so an image at a path can't be opened there. The newest 20 (up to 20 MiB) go with its first message.
- **Paths are made when they are read**, from the server's own attachments folder, never stored: a stored one would be wrong after a home moves, and could be another computer's.
- **Only the CLI inside can say that no chat runs**, right before the stop and in the same script. The app's own view of the workspace can be late, so it only decides whether to ask.
- **The version that asks is installed beside the running server's**, under its own launch key. The CLI of a newer version can't open a database that an older server is using, so a workspace that stays older keeps its own CLI for pairing and linking.
- **A failed update isn't tried again at once.** One that couldn't be installed waits ten minutes; one that didn't start waits for the next Connect or the next start of the app. A new server still upgrading its database is left to finish.

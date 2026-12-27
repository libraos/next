# 2174: follow-ups to Continue in Cloud

What the review and a hand test of [2172](2172-continue-in-cloud.md) found.

Upstream files:

- `apps/server/src/orchestration-v2/runtimeLayer.ts`: workflows take the shared `layerPeerCalls`.
- `apps/server/src/server.ts`: the same for clients, agents and moves; `layerServer` is exported for a test of this wiring.
- `packages/contracts/src/orchestratorMcp.ts`: `thread_import` takes `messageAttachments`.
- `packages/contracts/src/orchestrationV2.ts`: a failed move says whether it was `quiet` and whether the other machine was `unanswered`; a departing one keeps what its saved upload left out (`sentLeftOut`).
- `packages/contracts/src/peerLink.ts`: a move's error says the same, and `confirming` while the answer to a sent thread is lost.
- `packages/contracts/src/rpc.ts`: `threadHandoff.stays`.
- `packages/client-runtime/src/state/peerLinks.ts`: its query.
- `apps/server/src/auth/RpcAuthorization.ts`: its scope.
- `apps/server/src/observability/RpcInstrumentation.ts`: its span.
- `apps/server/src/ws.ts`: its handler.
- `apps/server/src/peer/handoff/ThreadHandoff.ts`: uploads the messages' files, names what stays (from the upload that is imported, after a replacement or a restart too), and words a lost call for a person.
- `apps/server/src/peer/handoff/ThreadHandoff.test.ts`: the files, an older machine, an unanswered move, and what stays after a replaced upload or a restart.
- `apps/server/src/peer/handoff/HandoffImport.ts`: claims those files for the new thread.
- `apps/server/src/peer/handoff/HandoffGit.ts`: leaves out what `staysHere` names.
- `apps/server/src/peer/handoff/HandoffGit.test.ts`: the same.
- `apps/server/src/peer/handoff/HandoffScratch.ts`: the same rule, and it tells what it left.
- `apps/server/src/peer/PeerMcpClient.ts`: tells a lost call from a refusal (`isTransportFailure`).
- `apps/server/src/peer/PeerLinks.testkit.ts`: tests can read what a peer stored.
- `apps/server/src/mcp/toolkits/project/handlers.ts`: `thread_import` hands the files on.
- `apps/server/src/mcp/toolkits/project/tools.ts`: the service it needs for them.
- `apps/server/src/orchestration-v2/ThreadImportService.ts`: the files are taken only with a new thread, and given back when it isn't written.
- `apps/server/src/orchestration-v2/importedHistory.ts`: an imported message can have files.
- `apps/server/testkit/CapturingCodexAdapter.ts`: can stand for another agent.
- `apps/web/src/components/ChatView.tsx`: the button under the message box also while the strip is hidden.
- `apps/web/src/components/chat/ThreadHandoffBanner.tsx`: Try again reopens the move that failed, and an unanswered one is said in the person's language.
- `apps/web/test/fakeEnvironment.ts`: tests can say where a thread's move stands.
- `apps/web/src/i18n/translations/*.json`: the copy.
- `docs/internals/05_remote.md`: where the server takes its links from.
- `docs/user/remote-access.md`: what a move leaves behind.

What to know before changing it:

- **One instance of the links and of the calls over them.** Layers memoize by reference and the first one built wins. The runtime built `PeerLinks` and `PeerMcpClient` without the relay, so in the real server no chat could move, while every test with its own layers passed. Both now come from `apps/server/src/agentd/relay/peerLayers.ts`, and a test in `WorkspacePeerLink.test.ts` builds the server's own layer and calls a workspace through it.
- **Files travel beside the messages, not in them.** The tool refuses an unknown top-level argument but drops an unknown key inside a message, so only this way does an older machine say that it can't take them. The move then names them in their messages instead.
- **A lost answer is not a failure.** After the thread was sent, only its own server finds out whether it arrived, and it keeps asking after a restart. The dialog reads that from the chat (`moveOutcome`) and never says that the chat didn't move before then.
- **What a call to a peer says is advice for an agent.** `ThreadHandoff` replaces it with words for a person, and `unanswered` lets clients say it in their language.
- **No move takes `.env`, `.env.*` or `node_modules`** unless they are committed, and then as committed: a change to one stays, staged or not. The conversation names them, from the upload the other machine imports: a saved upload keeps its list beside it in the `departing` state, since a retry after a restart packs nothing.

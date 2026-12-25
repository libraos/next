# 2258: Continue in Cloud with messages not sent yet

libraos/core#2258: a chat with a queued message never moved to Cloud. The server took the queue for a message sent in the meantime and refused, in English, at every try; a queue held after a stop never empties by itself. The dialog now shows those messages, and their text goes to the message box of the chat in Cloud. It follows [2172](2172-continue-in-cloud.md) and [2174](2174-continue-in-cloud.md).

What a reader of the code would not guess:

- **The queue is never taken apart.** The messages stay queued on the thread here, where nothing starts once it moves, so a move that fails has nothing to put back. They are held as the thread departs: a queued run that isn't held shows as work to come in the lists.
- **The move names the messages its person saw** (`quiet.queued`). One they didn't see, or one of those that was sent since, keeps the chat here. An app that names none is refused as before.
- **What the server queued by itself keeps nothing here**, such as a watch's news or a task's result. The app doesn't list it in the queue, so nobody could understand that refusal. It stays behind; subagents' reports go along as before.
- **The text goes there through the app, not the server.** A message box is the app's own, so nothing in the workspace has to know of it, and an older workspace works too. A move can wait for a reply longer than the dialog or the app is open, so what is owed is stored (`libraos:queued-along:v1`) and settled by what the chat's handoff comes to say. The queue is read again then: an edit or a removal made meanwhile counts.
- **A message removed from the queue was never sent.** The thread keeps it, with its cancelled run, so the history of every move leaves out what is queued or was cancelled before it started, with its files. It asks the message's own run: one steered into a reply belongs to that reply's run, and goes.
- **A rewind takes its turns out of the conversation too.** Edit from here marks every later run as rolled back, also one removed from the queue before, which then no longer reads as cancelled. The history leaves out all of them, with their files and their subagents' reports and branches, as the chat here does.
- **Only text goes.** The dialog says before the move that images, files and quotes don't. Unsent text already in the box here comes after the queue's.
- **A refusal has a code, and `message` stays English**, for agents and logs. `code` is any text in the contract, or an older app could not read an error with a new one. The app shows its own sentence for the codes it knows and a general one for others. The server's words come below it where they say what to change, such as which file has a conflict.
- **Only `quiet` moves changed.** One asked for by an agent, or made between machines, is still called off by anything queued.

Ours (no upstream counterpart):

- `apps/server/src/agentd/queuedMove.ts`: what is queued, and whether a move may leave it.
- `apps/web/src/components/agentd/queuedAlong.ts`: the text owed to the chat in Cloud.
- `apps/web/src/components/agentd/moveProblem.ts`: the refusals in the person's language.
- `apps/web/src/components/agentd/cloudSwitch.ts`, `ContinueInCloud.tsx`: the dialog and its move.
- `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx`: the flow in the app.
- `docs/user/workspaces.md`.

Upstream files changed:

- `packages/contracts/src/orchestrationV2.ts`: `queued` on a quiet move, `code` on a failed one.
- `packages/contracts/src/peerLink.ts`: the codes, and `code` on a move's error.
- `packages/contracts/src/rpc.ts`: `threadHandoff.stays` lists the messages not sent yet.
- `packages/client-runtime/src/state/peerLinks.ts`: that query is read again each time the dialog opens.
- `apps/server/src/peer/handoff/ThreadHandoff.ts` (+ test): takes the queue into account, leaves what was never sent or was rewound out of the history, and gives refusals their code.
- `apps/server/testkit/CapturingCodexAdapter.ts`: its provider can rewind, for the test of that.
- `apps/server/src/orchestration-v2/Orchestrator.ts`: a move may depart with the queue it names, holds it once departed, and a failed one lets the queue go on.
- `apps/web/src/components/chat/ThreadHandoffBanner.tsx`: a failed Continue in Cloud says why in the person's language.
- `apps/web/src/i18n/translations/*.json`: the copy, in every language.

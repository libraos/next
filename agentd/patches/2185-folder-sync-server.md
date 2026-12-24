# 2185: a folder without Git has a copy in the cloud workspace (server)

The computer's server copies such a folder to the person's workspace, keeps both in step and can undo what a reply changed. Ours: `apps/server/src/agentd/folderSync/` and `packages/contracts/src/agentdFolderSync.ts`, each file with what to know at its top. The app's side is a change of its own.

Upstream files:

- `packages/contracts/src/rpc.ts`: the methods `agentd.folderSync*` and `agentd.subscribeFolderSync`.
- `packages/contracts/src/index.ts`: exports the contract.
- `packages/contracts/src/clientRpcPermissions.ts`: which of the methods an app may call with which scope.
- `packages/contracts/src/environment.ts`: the capability `folderCopies`, of a server that can hold a copy.
- `packages/client-runtime/src/rpc/client.ts`: the subscription's tag.
- `apps/server/src/auth/RpcAuthorization.ts`: the methods' scopes.
- `apps/server/src/environment/ServerEnvironment.ts`: says that this server has `folderCopies`.
- `apps/server/src/observability/RpcInstrumentation.ts`: the methods' spans.
- `apps/server/src/ws.ts`: the methods' handlers.
- `apps/server/src/server.ts`: the service beside the workspace sessions, whose layer now has a name so both use one instance; the workspace's routes.
- `apps/server/src/peer/handoff/ThreadHandoff.ts`: a chat in a copied folder moves to the copy's project with its conversation only.
- `apps/server/src/peer/handoff/ThreadHandoff.test.ts`: the cases for such a chat.

What to know before changing it:

- **`folderPlan.ts` decides, and nothing else does.** It is pure, and its test lists every way the last version in step, the file here and the file there can relate. A file that one side can't name (left out by a rule, too large, unreadable) is held, never taken for deleted.
- **"In step" and "ready" are promises.** Whatever keeps them from being true is a reason to wait, with the files named: one that can't be read on either side, one that grew over the limit while the copy has another version, a folder that couldn't be made. What waits is tried again without a message or a turn, and keeps the turns that changed it (`owed`; `aside` for what stays there for now) until its save is shown under them.
- **No limit on a whole sync.** Files go one at a time in bodies of 8 MiB, so everything that changed goes, however much it is together. Only one file, or one new folder, over the limit stays on its side.
- **Content decides, not time, and is looked at where nothing else writes.** A plan names the content it expects to replace. No check in the file's place is late enough: another program can save right after it. So the disk moves the old file into a folder of its own beside it, compares it there, and only then puts the new one in its place, or deletes the old one. An edit made meanwhile goes back and wins, and the file goes through the next pass. After a crash in between, the next look gives the file back before anything is compared, or it would count as deleted.
- **An answer holds for the versions it was asked about.** Undo's question carries a mark of them, and a deletion its version. The answer brings that back; after another edit it is asked again.
- **A save is written down before its first file changes.** A crash leaves a save marked `writing`; the next look keeps the files it got to, so they are shown and can be undone, and takes them as in step, or the next sync would take an Undo of them for an older version. Content tells which files those are, but for a conflict's copy: another program's file can have the same, so the save notes each copy it made, and one without the note is made again.
- **A lock is only real on Windows.** `folderSync.windows.test.ts` has another process hold the files and runs nowhere else; the other suites imitate it.
- **The relay hands on whole answers only.** A stream from a workspace never arrives at this server, so it asks for activity with a request the workspace holds for up to 45 seconds. Files go in bodies of up to 8 MiB for the same reason.
- **Routes, not tools.** They take the session of a link with full access, so no agent's tool list holds them. A copy is asked for by an id only this computer knows, and every path is checked on both sides.
- **The workspace is untrusted.** Its names and links are checked here again, whatever its server says it checked.
- **The end of a turn is the workspace's word.** A run that waits for an answer still counts as working, and so does a background subagent. A server the agent left running doesn't: it might never end.
- **After a conflict the copy gets both versions.** The cloud's version is saved here first as "NAME (from Cloud)", and only then does the person's version replace it there, so the agent sees the folder as the person does. That version always gets a new file: one that has the same content already can be edited before the sync is done, and would take it along.

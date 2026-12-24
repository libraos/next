# 2185: a folder without Git has a copy in the cloud workspace (server)

The computer's server copies such a folder to the person's workspace, keeps both in step and can undo what a reply changed. Ours: `apps/server/src/agentd/folderSync/` and `packages/contracts/src/agentdFolderSync.ts`, each file with what to know at its top. The app's side is in [2185-folder-sync-app.md](2185-folder-sync-app.md).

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
- **Content decides, not time, and no look is the last.** A plan names the content it expects to replace. Another program can save right after any check, and one that has the file open can write to it even after it was moved. So nothing that replaces or deletes a file also removes it: the file itself is moved to a holding place in the app's data (or, when that is on another disk, to a hidden folder in the folder), compared there, and stays. Only a later look, minutes on and after each start, decides: a file that was edited since comes back as "NAME (recovered)", one that wasn't goes when it is as old as Undo's versions may be. Don't shorten this to a read right before a delete: four rounds of review each found a smaller gap in that.
- **Age alone deletes nothing.** An old file goes only once the system says that no program has it open, and it is read after that (`openFiles.ts`): in its holding place nobody opens it anew, so only then is its content final. Linux tells by a lease, on local disks only, and Windows by opening it for one program alone. macOS grants a lease to Apple's own programs only, so there a file waits for a restart of the computer. Where nothing can tell, it stays.
- **A note says where a held file is, before it is moved.** After a crash in between, the next look gives the file back before anything is compared, or it would count as deleted. When the notes can't be read, the sync waits. A file held in the folder itself moves with it, as when its drive gets another name, so the next look there writes its note anew.
- **An answer holds for the versions it was asked about.** Undo's question carries a mark of them, and a deletion its version. The answer brings that back; after another edit it is asked again.
- **A save is written down before its first file changes.** A crash leaves a save marked `writing`; the next look keeps the files it got to, so they are shown and can be undone, and takes them as in step, or the next sync would take an Undo of them for an older version. Content tells which files those are, but for a conflict's copy: another program's file can have the same, so the save notes each copy it made, and one without the note is made again.
- **A lock is only real on Windows.** `folderSync.windows.test.ts` has another process hold the files and runs nowhere else; the other suites imitate it.
- **The relay hands on whole answers only.** A stream from a workspace never arrives at this server, so it asks for activity with a request the workspace holds for up to 45 seconds. Files go in bodies of up to 8 MiB for the same reason.
- **Routes, not tools.** They take the session of a link with full access, so no agent's tool list holds them. A copy is asked for by an id only this computer knows, and every path is checked on both sides.
- **The workspace is untrusted.** Its names and links are checked here again, whatever its server says it checked.
- **The end of a turn is the workspace's word.** A run that waits for an answer still counts as working, and so does a background subagent. A server the agent left running doesn't: it might never end.
- **After a conflict the copy gets both versions.** The cloud's version is saved here first as "NAME (from Cloud)", and only then does the person's version replace it there, so the agent sees the folder as the person does. That version always gets a new file: one that has the same content already can be edited before the sync is done, and would take it along.

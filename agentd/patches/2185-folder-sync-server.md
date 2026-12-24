# 2185: a folder without Git has a copy in the cloud workspace (server)

The computer's server copies such a folder to the person's workspace, keeps both in step and can undo what a reply changed. Ours: `apps/server/src/agentd/folderSync/` and `packages/contracts/src/agentdFolderSync.ts`, each file with what to know at its top. The app's side is a change of its own.

Upstream files:

- `packages/contracts/src/rpc.ts`: the methods `agentd.folderSync*` and `agentd.subscribeFolderSync`.
- `packages/contracts/src/index.ts`: exports the contract.
- `packages/contracts/src/clientRpcPermissions.ts`, `apps/server/src/auth/RpcAuthorization.ts`: their scopes.
- `packages/contracts/src/environment.ts`, `apps/server/src/environment/ServerEnvironment.ts`: `folderCopies`, a server that can hold a copy.
- `packages/client-runtime/src/rpc/client.ts`: the subscription's tag.
- `apps/server/src/observability/RpcInstrumentation.ts`: their spans.
- `apps/server/src/ws.ts`: their handlers.
- `apps/server/src/server.ts`: the service beside the workspace sessions, whose layer now has a name so both use one instance; the workspace's routes.
- `apps/server/src/peer/handoff/ThreadHandoff.ts` (+ test): a chat in a copied folder moves to the copy's project with its conversation only.

What to know before changing it:

- **`folderPlan.ts` decides, and nothing else does.** It is pure, and its test lists every way the last version in step, the file here and the file there can relate. A file that one side can't name (left out by a rule, too large, unreadable) is held, never taken for deleted.
- **Content decides, not time, and is looked at where nothing else writes.** A plan names the content it expects to replace. No check in the file's place is late enough: another program can save right after it. So the disk moves the old file into a folder of its own beside it, compares it there, and only then puts the new one in its place, or deletes the old one. An edit made meanwhile goes back and wins, and the file goes through the next pass. A name is taken only by a call that fails when it is in use (a hard link, or the system's own rename without replacing); a disk with neither keeps its files as they are, and they wait. After a crash in between, the next look gives the file back before anything is compared, or it would count as deleted.
- **A replaced or deleted file isn't gone while a program has it open.** That program saves to that very file, wherever it was moved. So the file itself, not a copy, is kept in the app's data (`folder-files-kept`), and each look at the folder takes one that was saved to back as "NAME (recovered)", or under its own name when that is free. For a folder on another disk it is kept in `.libraos-saving-kept` in the folder, as a move to another disk makes a new file. So a deletion doesn't free room in a full workspace at once, and one that can't be kept isn't made.
- **Age alone deletes nothing.** A kept file is due after a day, or earlier over 500 MB in all, but goes only once the system says that no program has it open, and it is read after that (`openFiles.ts`): where it is kept nobody opens it anew, so only then is its content final. Linux tells by a lease, on local disks only, and Windows by opening it for one program alone. macOS grants a lease to Apple's own programs only, so there a file waits for a restart of the computer. Where nothing can tell, it stays, so both limits can be passed. Don't shorten this to a read right before or after the delete: each round of review found a smaller gap in that.
- **An answer about edited files holds for the versions it was asked about.** Undo's question carries a mark of them that the answer brings back; after another edit it asks again.
- **A save is written down before its first file changes.** A crash leaves a save marked `writing`; the next sync keeps the files it got to, so they are shown and can be undone.
- **The relay hands on whole answers only.** A stream from a workspace never arrives at this server, so it asks for activity with a request the workspace holds for up to 45 seconds. Files go in bodies of up to 8 MiB for the same reason.
- **Routes, not tools.** They take the session of a link with full access, so no agent's tool list holds them. A copy is asked for by an id only this computer knows, and every path is checked on both sides.
- **The workspace is untrusted.** Its names and links are checked here again, whatever its server says it checked.
- **The end of a turn is the workspace's word.** A run that waits for an answer still counts as working, and so does a background subagent. A server the agent left running doesn't: it might never end.
- **After a conflict the copy gets both versions.** The cloud's version is saved here first as "NAME (from Cloud)", and only then does the person's version replace it there, so the agent sees the folder as the person does.

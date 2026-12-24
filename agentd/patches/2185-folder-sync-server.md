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
- **Content decides, not time, and no look is the last.** A plan names the content it expects to replace. Another program can save right after any check, and one that has the file open can write to it even after it was moved. So nothing that replaces or deletes a file also removes it: the file itself is moved to a holding place in the app's data (or, when that is on another disk, to a hidden folder in the folder), compared there, and stays. Only a later look, minutes on and after each start, decides: a file that was edited since comes back as "NAME (recovered)", one that wasn't goes when it is as old as Undo's versions may be. Don't shorten this to a read right before a delete: four rounds of review each found a smaller gap in that.
- **Age alone deletes nothing.** An old file goes only once the system says that no program has it open, and it is read after that (`openFiles.ts`): in its holding place nobody opens it anew, so only then is its content final. Linux tells by a lease, on local disks only, and Windows by opening it for one program alone. macOS grants a lease to Apple's own programs only, so there a file waits for a restart of the computer. Where nothing can tell, it stays.
- **A note says where a held file is, before it is moved.** After a crash in between, the next look gives the file back before anything is compared, or it would count as deleted. When the notes can't be read, the sync waits.
- **An answer about edited files holds for the versions it was asked about.** Undo's question carries a mark of them that the answer brings back; after another edit it asks again.
- **A save is written down before its first file changes.** A crash leaves a save marked `writing`; the next sync keeps the files it got to, so they are shown and can be undone.
- **The relay hands on whole answers only.** A stream from a workspace never arrives at this server, so it asks for activity with a request the workspace holds for up to 45 seconds. Files go in bodies of up to 8 MiB for the same reason.
- **Routes, not tools.** They take the session of a link with full access, so no agent's tool list holds them. A copy is asked for by an id only this computer knows, and every path is checked on both sides.
- **The workspace is untrusted.** Its names and links are checked here again, whatever its server says it checked.
- **The end of a turn is the workspace's word.** A run that waits for an answer still counts as working, and so does a background subagent. A server the agent left running doesn't: it might never end.
- **After a conflict the copy gets both versions.** The cloud's version is saved here first as "NAME (from Cloud)", and only then does the person's version replace it there, so the agent sees the folder as the person does.

# 2185: a folder without Git runs in Cloud on a copy (the app)

libraos/core#2185: a folder that isn't in Git has nothing Cloud can clone. The app now copies it to the person's workspace, runs its chats there, and says what came back. The server's part is in [2185-folder-sync-server.md](2185-folder-sync-server.md); what is left when a folder can't be copied is [2183](2183-folder-without-git.md).

What a reader of the code would not guess:

- **This computer's server has all of the state.** The app keeps two things of its own: what the person said for a folder (`libraos:folder-copies:v1`, by account and folder) and which results that stay in Cloud they were told of. An app on another computer has no folder for the same chat, so it shows the chat without a line and sends as always.
- **`CloudFiles` has an answer of its own for it, `copy`.** It comes after what [2187](2187-no-git-installed.md) reads from the disk: a folder in a Git repository that can't be read isn't one to copy. A company's default asks for it; a picked Cloud asks as it is sent, and asks again after an earlier "Run on this computer".
- **A copy opens through `ensureProjectOn`, as every chat for Cloud does** ([2191](2191-other-account-project.md)). A project that is itself a copy counts as the folder it was made from: its chats stay in that copy, or get a new one once its workspace is gone. The server lists only the copies of the account signed in, so another account's stays a project elsewhere, which is asked about and gets nothing.
- **The folder is read from disk only where that decides something**: not for a folder that has its copy or a kept answer, nor for an account whose default isn't Cloud. It is read again at Send, because the question has to name what goes then.
- **The step before a message comes last**, after the wake and the models: only then can the workspace answer. A new copy counts as there only once the server lists it, or its first message would skip the step. A Browser annotation takes it too; Resume and Compact context don't. It is passed by while an agent works in the same chat. A line shows only when it takes longer than 0.7 seconds. It can take minutes, or wait for the person, so whose workspace it is is checked again after it, also for Send anyway and for a chat the person left ([2181](2181-cloud-account-switch.md)).
- **The saved line is a timeline row of its own**, after the last row of its turn. A turn that was stopped has no reply to hang it on, and its Undo must still be there.
- **A question about deleted files is at the end of the chat**, not under its turn, so it stays in sight until it is answered. The answer brings back the versions the line showed, so a file deleted anew meanwhile is asked about again.
- **Continue in Cloud shows what goes before it goes.** Chosen while the folder is still being read, it comes back to its confirmation.
- **The folder and its copy are one project** through `copyOf` on the project, which the grouping follows. They have no repository in common, and a made-up one would reach code that clones from it. "Keep separate" still splits them.
- **Auto balance is off for such a folder.** With both as one project it would send a chat to the machine with less to do, whatever was said for the folder.
- **A file opens from the folder on this computer**, also from a link in a reply: `Open in` and the links map the copy's path to it.

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/folderSync.logic.ts` (+ test), `folderSyncState.ts`, `folderSync.ts`, `folderFiles.ts`: what is shown, the state, the commands, and opening files here.
- `apps/web/src/components/agentd/FolderSyncLines.tsx`, `FolderCopyDialog.tsx`, `FolderCloudSettings.tsx`, `useFolderOnSend.tsx`: the lines, the question, the project's settings, and the step before a message.
- `apps/web/src/components/agentd/cloudFiles.ts`, `cloudRun.logic.ts`, `cloudRun.ts`, `useRunOnSend.tsx`, `cloudSwitch.ts`, `ContinueInCloud.tsx`: the copy as part of Run on → Cloud and of Continue in Cloud.
- `apps/web/src/components/agentd/storedAtom.ts`: a kept value as an atom, out of `cloudMachines.ts`. `companyCloud.ts` exports its atom.
- `apps/web/test/fakeFolderSync.ts`: this computer's server for such folders, in tests.
- `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx`: the flows to Cloud.
- `docs/user/workspaces.md`.

Upstream files changed:

- `packages/client-runtime/src/state/models.ts`: `copyOf` on a project.
- `packages/client-runtime/src/state/projectEntities.ts`: fills it.
- `packages/client-runtime/src/state/projectGrouping.ts` (+ test): groups by it.
- `apps/web/src/state/projects.ts`: which project is a copy of which.
- `apps/web/src/components/ChatView.tsx`: the step before a message, the end of the chat, Open in, and no Auto balance.
- `apps/web/src/components/chat/MessagesTimeline.logic.ts`, `MessagesTimeline.tsx`: the saved line's row.
- `apps/web/src/components/ChatMarkdown.tsx`: file links in such a chat.
- `apps/web/src/components/chat/ThreadDetailsPanel.tsx` (+ test): Open in gets its own machine and folder.
- `apps/web/src/components/settings/ProjectSettingsPanel.tsx`: the Cloud section.
- `apps/web/test/fakeEnvironment.ts`: the fake server's folders and editors.
- `apps/web/src/components/ChatView.chatPanels.browser.test.tsx`: the lines, Undo and the step before a message, in the app.
- `apps/web/src/i18n/translations/*.json`: the copy, in every language.

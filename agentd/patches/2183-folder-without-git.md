# 2183: a folder without a Git remote runs where its files are

libraos/core#2183: for an account on its company gateway, a new chat in a folder without a Git remote went to Cloud by default, which has no way to get its files, and started in the workspace's empty home folder. It now runs on the computer the folder is on, with a line that says why. Cloud picked for such a folder asks before it sends.

What a reader of the code would not guess:

- A project without a `repositoryIdentity` has no remote, or its server hasn't looked yet: the server sends `null` for both. Only `resolvedRepositoryIdentityRoots` of the shell stream tells them apart, and the shell state dropped it. It now keeps the projects whose folder was found without a remote (`withoutRemote`). The server names them again at every connection, so nothing about them is stored.
- While that isn't known, a Send waits (20 seconds at most) and Run on shows this computer, as while LibraOS hasn't said whether the account is on a company gateway. The model shown is this computer's then, and a Send goes out with that one on either side.
- A local-path remote is no remote here, as for the rest of the app: a workspace can't reach it.
- A project of a cloud workspace is on no computer of the person's, so this question isn't asked of it. Its own is in [2191](2191-other-account-project.md).
- The question holds no message. Its two buttons are a new Send of what the box shows then.
- A picked Cloud is kept with the draft (`libraos:run-on-choices:v1`), as it is no longer the default everywhere. "Send without the files" is kept with the folder it was said of: the draft moved to another folder asks again.
- "Run on this computer" goes out with the model that was shown as it was chosen, picked or not (core#2187). When this computer has no agent for it, the message goes back to the box.

Ours (no upstream counterpart):

- `packages/client-runtime/src/agentd/folderRemotes.ts`: which folders have no remote.
- `apps/web/src/components/agentd/cloudFiles.ts`: whether Cloud gets a project's files, and the wait.
- `apps/web/src/components/agentd/cloudRun.logic.ts`, `cloudRun.ts`, `useRunOnSend.tsx`: the default, the question and the line.
- `apps/web/src/components/agentd/useCompanyModels.ts`: the model shown meanwhile.
- `apps/web/src/components/agentd/cloudSwitch.ts`, `ContinueInCloud.tsx`: Continue in Cloud waits for the same answer, and says why such a chat stays.
- `apps/web/src/components/agentd/companyCloud.logic.test.ts`, `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx`, `ChatView.runOnCloud.browser.test.tsx`: the default, and the sends in the app.
- `docs/user/workspaces.md`.

Upstream files changed:

- `packages/client-runtime/src/state/environmentShells.ts`: the shell state keeps those folders.
- `apps/web/test/fakeEnvironment.ts`: the fake server says which folders it looked at, and sends new projects to every connection.
- `apps/web/src/i18n/translations/*.json`: the copy, in every language.

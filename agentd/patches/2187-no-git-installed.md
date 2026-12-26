# 2187: a computer without Git

libraos/core#2187: without a working Git, the server couldn't say whether a folder has a Git remote, so a Send for an account on its company gateway waited 20 seconds and offered Retry without end. On a Mac without the command line tools each try also opened Apple's installer window.

What a reader of the code would not guess:

- A folder with no `.git` in it or above it, and which isn't a bare repository, has no remote. The resolver reads that from the disk and starts no process. It doesn't remember it either: a clone can take the folder's place within the minute such an answer was kept.
- On a Mac, `/usr/bin/git` and `/usr/bin/xcrun` always exist. Without developer tools, starting either opens the installer. `xcode-select --print-path` never does, so it is asked first, and `git` then becomes a path that doesn't exist: every caller sees what it sees on a computer without Git.
- Git's own refusals exit 128. Any other code from `git rev-parse` is a Git that can't run, such as Xcode's before its licence is accepted, and no longer reads as "no repository".
- The shell stream names only folders whose lookup worked, so `agentd.folderGit` says the rest: the folder is in a repository and there is no Git to read it. It looks again each time it is asked, and a lookup that works goes out on the shell stream. An older server doesn't know the request, which reads as "not missing", and the wait is as before.
- Such a project runs where it is, as a folder without a remote does. When nobody can say (a stalled disk), **Run on this computer** stands beside **Retry**.
- That a folder has no remote is kept by project, and forgotten when the project is removed, moves or gains a remote.
- Whether LibraOS had answered for the account is read as the message is sent, not after the wait for the folder.

Not covered: agents run `git` themselves, and on a Mac without the tools theirs can still open the installer. The device tools run `xcrun`.

Ours (no upstream counterpart):

- `apps/server/src/agentd/repositoryOnDisk.ts`, `folderGit.ts` (+ test).
- `packages/shared/src/agentdMacGit.ts`.
- `packages/client-runtime/src/agentd/folderRemotes.ts` (+ test).
- `packages/contracts/src/agentd.ts`, `packages/client-runtime/src/state/agentd.ts`: the request.
- `apps/web/src/components/agentd/cloudFiles.ts`, `cloudRun.logic.ts`, `cloudRun.ts`, `useRunOnSend.tsx`, `cloudSwitch.ts`, `ContinueInCloud.tsx`.
- `apps/web/src/components/agentd/companyCloud.logic.test.ts`, `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx`.
- `docs/user/workspaces.md`.

Upstream files changed:

- `apps/server/src/project/RepositoryIdentityResolver.ts`: asks the disk first, and tells a Git that can't run from a folder without a repository.
- `packages/shared/src/shell.ts` (+ test): a Mac without developer tools has no Git.
- `packages/provider-cursor/src/server/workspaceMcpServers.ts`: its `git` goes through that lookup.
- `packages/client-runtime/src/state/environmentShells.ts`: drops what it knew of projects that are gone.
- `packages/contracts/src/rpc.ts`, `apps/server/src/ws.ts`, `apps/server/src/auth/RpcAuthorization.ts`, `apps/server/src/observability/RpcInstrumentation.ts`: the request.
- `apps/web/test/fakeEnvironment.ts`: answers it, and puts another project in a folder.
- `apps/web/src/i18n/translations/*.json`: the copy, in every language.

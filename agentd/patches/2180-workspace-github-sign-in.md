# 2180: a cloud workspace signs in to GitHub without a terminal

A private repository needs a GitHub sign-in inside the workspace. **Sign in to GitHub** runs GitHub's own device sign-in there and shows its one-time code, in the notice of a held Send, in Continue in Cloud and beside GitHub under Credentials.

Ours (no upstream counterpart):

- `apps/server/src/agentd/agentdWorkspaceGitHub.ts` (+ test): the sign-in inside, over `workspace exec`.
- `apps/server/src/agentd/agentdWorkspaceCredentials.ts` (+ test): an account that can't read the repository, and one checkout at a time in a workspace.
- `apps/server/src/agentd/AgentdBridge.ts`, `packages/contracts/src/agentd.ts`: three more actions of `agentd.workspaceCredential`, so no new method.
- `apps/web/src/components/agentd/workspaceGitHub.ts`, `WorkspaceGitHubSignIn.tsx`: its state by workspace, and its buttons and words.
- `cloudRun.ts`, `cloudRun.logic.ts`, `cloudSwitch.ts`, `useRunOnSend.tsx`, `ContinueInCloud.tsx`: the steps wait for it, as they do for the agreement.
- `AgentdPageWorkspaces.tsx`, `AgentdWorkspaceAccess.tsx`, `AgentdWorkspaceCredentials.tsx`: `/machines#github-NAME` opens a workspace's Credentials at GitHub.

Upstream files:

- `apps/web/src/i18n/translations/*.json`: the copy.

What to know before changing it:

- **`gh` needs no terminal, and must not have one.** At a pseudo-terminal it first asks for the colors and hangs. Without one and with `TERM=dumb` it prints the code on stderr and waits.
- **A `gh` left behind still signs in.** `sshd` doesn't end a command without a terminal when its connection goes, so the script ends `gh` once its own stdin closes. Cancel, a quit app and a lost connection all rely on that.
- **What `gh` prints is never passed on.** Its output has the code, so every failure is in fixed words, by GitHub's error code.
- **The sign-in is one for each workspace.** A second start joins the first, and whatever waits in the app (a chat, a move, Credentials) hears the same end.
- **Console's access stays.** A workspace with GitHub access from LibraOS Console shows no button under Credentials, and a repository it can't read keeps Engine's own words: that access is widened in Console.

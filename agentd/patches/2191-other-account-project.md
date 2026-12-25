# 2191: a project in another account's workspace, or in a removed one

libraos/core#2191: a new chat from a project whose only copy is in another account's cloud workspace went to the home folder of the workspace in use now, with none of the project's files and no word of it. The same happened after a switch of team, and with a workspace since removed.

What a reader of the code would not guess:

- **The home folder needs a reason.** `ensureProjectOn` in `cloudRun.ts` is the one place that decides on it, and takes the reason as `without`: a chat with no project, or one the person sent without the files. Any other project whose files can't get there throws `ProjectElsewhereError`, so a new path to Cloud fails loudly instead of falling through.
- **It is asked before anything is opened.** `checkProject` runs as soon as LibraOS Engine's list says which workspace Cloud uses, before one is opened, woken or billed. Not earlier: another sign-in alone doesn't rule a workspace out, as a gateway key set by hand stays.
- **A project already on the workspace Cloud uses stays the project it is**, with a Git remote or without.
- **A workspace's project can lack a remote it has.** The app knows only what that server said while it was connected, and it can't be asked any more. Then only what this app had checked out there counts (`libraos:cloud-checkouts:v1`, written once the checkout is registered). A project on this computer of the same name and folder says nothing: it can be another owner's (core#2196). Without that record the chat asks.
- **A folder in the workspace says as little.** The server's `checkout` takes `~/src/REPO` that is there already only when it is a repository itself whose `origin`, as Git resolves it, is OWNER/REPO on github.com, and refuses otherwise. The command the Machines page shows after a failure is the same script (core#2196).
- **"Send without a project" is read before the repository**, which can be found after the question was asked. Forks are compared by their own `origin`, not by the upstream they share (core#2196).
- **The home folder of another workspace is a project too.** Its files stay behind as any project's do, so a chat there asks as well. Only the No project folder goes along unasked.
- **A removed workspace leaves the list of Cloud machines** once its name is used again, while its projects stay in the sidebar. The accounts kept with each machine still tell that it was one (`workspaceMachineAtom`). One connected before accounts were kept isn't told, and its Send ends as it does for a computer that is off.
- "Send without a project" is kept with the draft and its project, as "Send without the files" is.

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/cloudRun.ts`, `cloudRun.logic.ts` (+ test): the rule, the check and the record.
- `apps/server/src/agentd/agentdWorkspaceCredentials.ts` (+ test): the workspace's checkout.
- `packages/shared/src/agentdWorkspaceCheckout.ts`: its script.
- `apps/web/src/components/agentd/AgentdPageWorkspaces.tsx` (+ browser test): shows that script.
- `apps/web/src/components/agentd/useRunOnSend.tsx`: the line and its button.
- `apps/web/src/components/agentd/cloudAccounts.ts`, `cloudFiles.ts`, `cloudSwitch.ts`.
- `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx`: the sends in the app. The new chats of core#2181 there are now in a project with a Git remote, as the home folder asks.
- `docs/user/workspaces.md`.

Upstream files changed:

- `packages/shared/package.json`: export `agentdWorkspaceCheckout`.
- `apps/web/src/i18n/translations/de.json`: the copy.
- `apps/web/src/i18n/translations/en.json`: the copy.
- `apps/web/src/i18n/translations/es.json`: the copy.
- `apps/web/src/i18n/translations/fr.json`: the copy.
- `apps/web/src/i18n/translations/ja.json`: the copy.
- `apps/web/src/i18n/translations/ko.json`: the copy.
- `apps/web/src/i18n/translations/pl.json`: the copy.
- `apps/web/src/i18n/translations/pt-BR.json`: the copy.
- `apps/web/src/i18n/translations/ru.json`: the copy.
- `apps/web/src/i18n/translations/sv.json`: the copy.
- `apps/web/src/i18n/translations/zh.json`: the copy.

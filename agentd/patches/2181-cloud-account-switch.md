# 2181: Cloud goes by the account signed in now

Signing in as another person, or switching teams, left the first account's workspace in use: LibraOS Engine still lists it under its name, and the app took it for its own. The flow is in `apps/web/src/components/agentd/cloudAccounts.ts` (what is kept apart, and the connection) and `standingOf` in `cloudRun.logic.ts` (whose a workspace is). The server's side is `unmanaged` and `connectedWith` in `apps/server/src/agentd/agentdWorkspaces.ts` and `AgentdWorkspaceSessions.ts`.

Upstream files:

- `apps/web/src/components/ChatView.tsx`: the wake hook is told the thread's machine also while it is connected, so a Send there can be checked first. Send on a Browser annotation, Resume, Compact context and a dictated Send go through the same check.
- `apps/web/src/i18n/translations/en.json`: the copy in English, as `i18n:generate` writes it.
- `apps/web/src/i18n/translations/de.json`: the copy in German.
- `apps/web/src/i18n/translations/es.json`: the copy in Spanish.
- `apps/web/src/i18n/translations/fr.json`: the copy in French.
- `apps/web/src/i18n/translations/ja.json`: the copy in Japanese.
- `apps/web/src/i18n/translations/ko.json`: the copy in Korean.
- `apps/web/src/i18n/translations/pl.json`: the copy in Polish.
- `apps/web/src/i18n/translations/pt-BR.json`: the copy in Brazilian Portuguese.
- `apps/web/src/i18n/translations/ru.json`: the copy in Russian.
- `apps/web/src/i18n/translations/sv.json`: the copy in Swedish.
- `apps/web/src/i18n/translations/zh.json`: the copy in Chinese.

What to know before changing it:

- **Engine's answer decides, not the owner's name.** Its list keeps naming the person who opened a workspace. `state_detail` `missing` is the gateway's word for the key Engine holds now. "No key" is read from Engine's text, as it has no code for it; any other problem can be an outage and proves nothing.
- **A key set by hand stays through any sign-in.** So another account signed in only means that Engine has to be asked. A workspace it can manage is used, whoever connected it.
- **An outage changes nothing.** `unsaid` neither connects nor disconnects, and Cloud opens no second workspace while it can't tell.
- **Not the switch in Environments.** Turning a machine off there hides its chats. The app ends its own connection instead (the supervisor's `disconnect`), which keeps them listed, tells the workspace nothing and stops nothing in it.
- **A switch counts from its own answer** (`answeredAccount` in `apps/web/src/lib/libraosGatewayState.ts`), as do a sign-in and a sign-out. The status read before it still names the account before, and a Send in that moment would go to that one's workspace. So who is signed in is asked of `signedIn` there, never of the status.
- **A Send can be faster than Engine's list.** It is asked again before anything goes to a machine another account connected, one Engine couldn't tell of (`unsaid`), or one this app knows no account of while there is no list, as after an update in an outage. A list that failed is no list: it says nothing of whose a workspace is. A queued Send looks once more as it goes out.
- **Nor does a list from before the last switch count** (`answeredAt`), which matters for a machine this app knows no account of. It is asked for again in the same step as the switch is noted, so no older one comes in later.
- **Accounts are told apart by LibraOS's id** (`accountId`), as one person's teams can share a name. The server knows it from the sign-in or the switch. `tenantId` in its stored account stays apart: it says that this computer signed in to that account itself, which only then gets a company key.
- **A machine connected before accounts were kept has no `connectedWith`.** Engine's "no key" then counts as another account's, and an outage as `unsaid`.
- **What goes out past the message box needs its own check.** `sendOnceKnown` in `cloudAccounts.ts` is that; `holdsForTarget` in the chat view is for what the draft already has.
- **Engine can hold a company key for a while after sign-out**, when it was busy. `companyKeyLeaving` says so: the list then counts that key as gone, and no workspace is opened with it.
- **The last answer about the company gateway outlives a switch.** While it is read again it is still the other account's, and what is remembered of the new one doesn't say that Engine has its key. `companyCloud.ts` says `unread` until LibraOS answered for this account.
- **Steps end on a switch** (`endIfSwitched`). They can wait for minutes, for a workspace, a server update, the agreement or a GitHub sign-in. The server too updates only a workspace that the account signed in now connected.
- **A chat that stands on another account's workspace shows this computer's models** (`leavesFor` in `useCompanyModels.ts`), until the new account's workspace lists its own. That one's default, and a default set for the project there, are the other account's.
- **A held Send keeps the model it showed** (`useHeldModel`). What a default goes by, as the model last used on Cloud, is read again after a switch, so it can change while Engine is asked.

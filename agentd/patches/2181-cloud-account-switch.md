# 2181: Cloud goes by the account signed in now

Signing in as another person, or switching teams, left the first account's workspace in use: LibraOS Engine still lists it under its name, and the app took it for its own. The flow is in `apps/web/src/components/agentd/cloudAccounts.ts` (what is kept apart, and the connection) and `standingOf` in `cloudRun.logic.ts` (whose a workspace is). The server's side is `unmanaged` and `connectedWith` in `apps/server/src/agentd/agentdWorkspaces.ts` and `AgentdWorkspaceSessions.ts`.

Upstream files:

- `apps/web/src/components/ChatView.tsx`: the wake hook is told the thread's machine also while it is connected, so a Send there can be checked first.
- `apps/web/src/i18n/translations/*.json`: the copy.

What to know before changing it:

- **Engine's answer decides, not the owner's name.** Its list keeps naming the person who opened a workspace. `state_detail` `missing` is the gateway's word for the key Engine holds now. "No key" is read from Engine's text, as it has no code for it; any other problem can be an outage and proves nothing.
- **A key set by hand stays through any sign-in.** So another account signed in only means that Engine has to be asked. A workspace it can manage is used, whoever connected it.
- **An outage changes nothing.** `unsaid` neither connects nor disconnects, and Cloud opens no second workspace while it can't tell.
- **Not the switch in Environments.** Turning a machine off there hides its chats. The app ends its own connection instead (the supervisor's `disconnect`), which keeps them listed, tells the workspace nothing and stops nothing in it.
- **A Send can be faster than Engine's list.** It is asked again before anything goes to a machine another account connected.
- **Engine can hold a company key for a while after sign-out**, when it was busy. `companyKeyLeaving` says so, and the list then counts that key as gone.

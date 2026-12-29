# 2268: a workspace registers again after the person signs in again

libraos/core#2268. When a person's LibraOS sign-in ends on Console, the sign-ins it minted for their workspaces end with it, and so do the workspaces' relay hosts and the LibraOS keys they were given. After signing in again, Connect reused the registration this computer kept, the server inside gave no pairing link for it, and only Disconnect helped. Now Connect registers the workspace again with the present sign-in: from Send to Cloud, Retry, Continue in Cloud and Reconnect, and on a wake where that takes no browser. The app asks for it by itself once after each sign-in, and on Retry now in a chat.

What a reader of the code would not guess:

- **LibraOS's own list decides, not the server inside.** When the pairing step gives no link, this computer reads the account's computers (`GET /v1/environments`) with its own sign-in, else with the workspace's. Only an answer without the workspace, or a refusal of the sign-in that registered it, counts. No answer, a failed one, or a workspace still on the list changes nothing: the pairing step's error is shown as before. A wake reads the list first, as it has no pairing step.
- **The server inside can be of any version**, since it isn't asked. Its relay status (`removed`, close codes 4401 and 4403) says the same, but it is written by the running server, can be from before a new registration, and an older one lacks it. Connect puts this app's version inside first, as before. The one case it can't: a chat runs there on a server from before core#2138. Then nothing is changed, the answer says that a chat is running on an older LibraOS Next and to connect once it ends, and that Connect registers it again.
- **The environment ID, the chats and the folder copies stay**, as do code pairings inside and the key of the workspace's own gateway. The LibraOS key the ended sign-in had made was revoked with it, so a workspace that ran on it gets a new one and its server starts again. A key the person set stays.
- **The old host's address is given up last.** An app that drops the only address of an environment also drops the unsent text in its chats. So the record names the hosts it was before (`replacedHostIds`), Connect answers them, and the app adds the new address before it removes theirs. Only an address this app already saved for that workspace lets the new one in. Disconnect and Remove give all of them up.
- **Folder copies go by a link of their own** (`WorkspacePeerLink`), which names the relay host and is only made when there is none. A new registration drops it, or every copy after that would ask the old host and say that the workspace didn't answer.
- **A failed try is not a Disconnect.** A host revoked under the workspace's name takes its addresses out of the app, so the new registration is kept under a key of its own (as a removed workspace's is) until it is in use. Whatever fails before that, or a restart, revokes the new host alone; the old record stays with its address and is marked `dropped`. The mark is what the next Connect or wake goes by, since the server inside may already hold the failed try's host. Only a workspace that had to take another identity gives the old record up. It is another environment from then on, so the app keeps the old one with its address and unsent text: Connect takes away only an address of the environment it connects.
- **Another person's or team's registration is never touched**: the checks of a reused registration (account, team, Console, host, environment, host key) come first.
- **A chat on a machine that is offline can't send, so its Send never asked for a Connect.** The plain retry goes on with the saved address, which LibraOS dropped. So `CloudReconnectKeeper` looks once after each sign-in answered here, when Engine's list is from after it, and Retry now does the same when pressed. Both try the plain retry first, and connect only when one more try failed and Engine lists the workspace as running, so a connection that only dropped comes back with no Connect.
- **Only a workspace this account connected** (`connectedWith.signedIn`, besides `standingOf`). One that Engine can manage with a key set by hand can be another account's, and a Connect would take it over. A machine switched off in Environments stays off, also when that is during the Connect: pairing would switch it on.
- **No browser page that nobody asked for.** After a sign-in, a Connect that needs an approval ends there without a word, and Retry now opens the page.
- **One Connect and one wake at a time for each workspace, app-wide** (`connectWorkspaceMachine`, `wakeOnce`), whoever asks: the chat, a Send, Machines. Another joins it, and a Connect waits for a wake.
- **A saved workspace isn't looked at again after that sign-in.** Its wake registers it again.
- **The phone apps need nothing.** They reach a workspace through the account's list by its environment ID, and only the desktop app beside LibraOS Engine connects one.

Upstream file:

- `apps/web/src/components/chat/useSystemComposerBanners.tsx`: Retry now also connects a running Cloud workspace, where it only woke a saved one.

Ours:

- `apps/server/src/agentd/AgentdWorkspaceSessions.ts`: the check and the new registration on Connect and on a wake.
- `apps/server/src/agentd/workspaceRelay.ts`: `registrationDropped`, `replacedHostIds`, `dropped` and every route of a record.
- `apps/server/src/agentd/AgentdWorkspaceSessions.test.ts`: the cases above; the fake inside asks the test relay for its pairing link, as the real one does.
- `apps/server/src/agentd/relay/testRelay.ts`: ends a sign-in as an admin does, and signs in again.
- `packages/contracts/src/agentd.ts`: `replacedHostIds` on Connect's answer, `registeredAgain` on a wake's. Both optional, so an older app or server goes on as before.
- `apps/web/src/components/agentd/workspaceConnect.ts`: the order of the addresses, pairing after a wake, and one Connect or wake at a time.
- `apps/web/src/components/agentd/cloudRun.ts`, `apps/web/src/components/agentd/AgentdPageWorkspaces.tsx`: a wake that registered the workspace again pairs with it, and joins one under way.
- `apps/web/src/components/agentd/cloudWake.ts`, `apps/web/src/components/agentd/cloudAccounts.ts`, `apps/web/src/components/agentd/AgentdWorkspaceRoutesCleanup.tsx`: the Connect after a sign-in and on Retry now.
- `apps/web/src/components/agentd/useWakeOnSend.tsx`: its banner, in the wake's place: under way, the code to approve, and why it failed.
- `apps/web/src/components/agentd/AgentdWorkspaceAccess.browser.test.tsx`, `apps/web/src/components/agentd/AgentdPageWorkspaces.browser.test.tsx`, `apps/web/src/components/ChatView.runOnCloud.browser.test.tsx`: a test of each.
- `docs/user/workspaces.md`: what happens to a workspace when the sign-in ended.

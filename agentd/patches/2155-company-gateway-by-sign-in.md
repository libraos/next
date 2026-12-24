# 2155 — Enterprise members only sign in: the company gateway and Cloud are set up by themselves (libraos/core#2155)

A person whose account is on its company gateway signs in to LibraOS and needs nothing else. The server gets a short-lived key for them from LibraOS Console, with this computer's own sign-in, and sets it in LibraOS Engine. New chats then run on Cloud by default. Everyone else sees no change.

What a reader of the code would not guess:

- `<state>/agentd/company-gateway.json` records the key set here: the gateway's origin, the key's id, when it ends and whose it is, never the key. A key in Engine with no such record is the person's and is left alone. `{"state":"left"}` means the person set or cleared the gateway in Settings: none is set until they sign in again or ask for it ([2211](2211-own-key-blocks-company-gateway.md)).
- The record alone never lets a key be cleared or replaced, nor does the gateway's address: the person may have set their own key for the same gateway in a terminal since, and Engine may hold its only copy. Engine has to confirm it. Our key is set with `credential set --account`, and the id of that change in `config history` is kept in the record. The id is needed as well: `workspace defaults` doesn't say whose a key is once its gateway refuses it, as it does every ended key, or while Engine opens on LibraOS Cloud. When neither tells (a terminal user who isn't Engine's owner sees no history, and it goes back 50 changes), the key stays and the person is told how to clear it.
- `credential set` doesn't say which change it made, and the history doesn't say which change put which key there. So the history is read right before and right after our set, and the id is kept only when the gateway changed once in between. The person can save a key in a terminal just as ours is set: with that change's id taken for ours, a sign-out would clear their key.
- Asking Console for a new key ends the one before it. So Engine is asked first whether it holds a key of the person's, and a key Engine couldn't take yet stays in memory for the next try.
- Engine is asked again once Console has answered, which can take 20 seconds: the person may have set their own key in Engine meanwhile. The read of the history right before the set is the last look: when it names another change than the one the key was judged by, or none, Engine isn't told to set anything and the record goes back to what it was. A key set between that read and Engine's own lock can still be replaced: `credential set` has no compare-and-set.
- `workspace defaults` can wait a minute for a gateway and then name the key Engine held before that. So before any set or clear, sign-out included, `config history` is read on both sides of it and has to name the same last change, one that was made by the first read ([2211](2211-own-key-blocks-company-gateway.md)). When there is no history, `workspace defaults` has to give the same answer twice.
- A key for LibraOS's own address is no gateway key when the sign-in put it there for models (`init --model-key`), and is the person's when they saved it for that address, as Engine itself decides (`workspaceOwnGateway`). `config history` tells the two apart. When it can't, whether Engine opens on LibraOS Cloud over that key does.
- The key's end is counted from Console's `Date` header, so a wrong clock here makes no fresh key look ended.
- At its longest life (30 days) a renewal no longer moves the end: a new key is set while the old one works, so nothing closes.
- Engine doesn't say why a workspace was saved. When a new key is set, the server asks that gateway itself, for five minutes, with the key still in memory, which workspaces it saved as `entitlement_closed`, and wakes only those, through Engine. Engine's wake renews the model key inside.
- This computer's sign-in stays its own account's through a team switch, so another team gets no key before a sign-in with it, which the app then asks for ([2188](2188-team-switch-sign-in.md)); switching back does.
- Not on the phone apps or in a browser: only the desktop app connects a workspace, as for Run on → Cloud before.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosGateway.ts` — `setUp` and `workspaceLimits` on the credits answer's `gateway`.
- `apps/server/src/gateway/companyGatewayKey.ts` — whose key Engine holds; set, renewed, replaced, removed.
- `apps/server/src/gateway/gatewayCredits.ts`, `LibraosGateway.ts` (+ test) — Console's answers, and when each is asked for.
- `apps/server/src/agentd/companyWorkspaces.ts` (+ test) — the closed workspaces opened again.
- `apps/server/src/agentd/AgentdBridge.ts`, `agentdWorkspaces.ts` (+ test) — the gateway key Engine holds, whether it is the account's, and the gateway's last change.
- `apps/web/src/components/agentd/companyCloud.logic.ts` (+ test), `companyCloud.ts` — where the company gateway stands, remembered for a start.
- `apps/web/src/components/agentd/cloudRun.logic.ts`, `cloudRun.ts`, `useRunOnSend.tsx`, `runOnEntries.ts` — the default, the person's own choice for a chat, and the wait.
- `apps/web/src/components/agentd/AgentdWorkspaceSource.tsx` (+ browser test) — whose gateway it is.
- `apps/web/src/components/agentd/workspaceSource.logic.ts`, `AgentdWorkspaceGateway.tsx` — an account's key for a gateway is that gateway's, not LibraOS Cloud's.
- `apps/web/src/lib/libraosGatewayState.ts` — the status and balance reads, for use outside a view.
- `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx` — the sends, in the app.
- `docs/user/workspaces.md`.

Upstream files changed:

- `apps/server/src/server.ts` — the layer that opens closed workspaces again.
- `apps/server/src/ws.ts` — a gateway set or cleared in Settings goes through the LibraOS sign-in's service, which then forgets its own key.
- `apps/web/src/components/ChatView.tsx`, `chat/ChatComposer.tsx` — nothing about this computer's models stops or warns in a chat that goes to the company gateway.
- `apps/web/src/components/chat/RightPanelSurfaceContent.tsx`, `preview/PreviewPanel.tsx` — such a chat's preview notes can't be sent on their own, as they would go out from this computer.
- `apps/web/src/components/BranchToolbar.tsx` — choosing a machine leaves the default.
- `apps/web/src/components/AddProjectToMachineDialog.tsx`, `apps/web/src/hooks/useStartTriage.ts` — a chat opened for one machine stays there.
- `apps/web/src/i18n/translations/*.json` — the new copy, in every language.

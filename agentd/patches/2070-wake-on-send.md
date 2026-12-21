# Run on Cloud: wake a saved workspace on send (libraos/core#2070, part of #2061 P2)

A thread whose machine is one of this computer's Cloud workspaces, and which the gateway reports saved (or saving, waking, or saved at its spending limit), shows its own banner in place of "X is reconnecting": **Saved while idle** (or **Saved at its spending limit**), "Your files are kept. Send a message or Wake to continue.", with **Wake**, and **Waking…** while it wakes. Wake is Run on → Cloud's own wake through LibraOS Engine (the server then starts LibraOS Next inside again, as it already did), followed by a reconnect and a wait for the machine to answer; a refused wake shows the gateway's reason. **Retry now** on such a machine wakes it too, after asking Engine again, since the list read when the machine went offline can predate the save.

Send stays on in such a thread: it wakes the workspace, keeps the message in the composer with a banner saying it is queued (Cancel drops it), and sends it once the machine answers, as the person left it: an edit meanwhile keeps it for another Send. A failed wake (spending limit, wake error, no answer in time) shows the reason, and the message is still in the composer. The draft never leaves the composer, as with Run on → Cloud's progress line, so attachments and an edit meanwhile need no restoring.

Which workspace a machine is: Engine's list doesn't know, so the server adds `environmentId` to each workspace whose relay registration this computer keeps (`AgentdWorkspaceSessions.list`, served for `agentdWorkspaces`). The client reads the list only while the thread's machine is offline, and again every 15 s while the gateway's state may still change. SSH, local and any other machine are never in the list, so they keep today's banner and Send.

Ours: `apps/web/src/components/agentd/{cloudWake.ts,useWakeOnSend.tsx}`, `cloudRun.ts` (exports its wake and wait), `apps/server/src/agentd/AgentdWorkspaceSessions.ts` (`list`), and their tests (`ChatView.runOnCloud.browser.test.tsx`, `AgentdWorkspaceSessions.test.ts`); `packages/contracts/src/agentd.ts` adds `AgentdWorkspace.environmentId`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Follow-ups: the phone (P4) and Settings → Connections' Retry now still only reconnect; a wake whose server inside doesn't come back (its registration no longer this computer's) ends in "didn't answer" rather than connecting again with a sign-in.

## Upstream files changed

- `apps/server/src/ws.ts`: `agentdWorkspaces` is answered by `AgentdWorkspaceSessions.list`, which names each workspace's machine. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/ChatView.tsx`: reads the offline machine's Cloud workspace, passes it to the system banners, adds the wake banner beside Run on's line, lets Send wake it, and keeps Send on. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/useSystemComposerBanners.tsx`: no "reconnecting" banner while the saved workspace's own shows; Retry now wakes a saved workspace. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ChatComposer.tsx`: `sendWakesEnvironment` keeps Send on for a draft with content while the machine is offline. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json`: the new copy. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

# 2078 — LibraOS models for every Cloud workspace, key on wake (core#2078)

A Cloud workspace connected before core#2069, or whose key was revoked, has no LibraOS Gateway agents, so its model picker listed only its own providers and no LibraOS model could be chosen there. Now, when this app reaches such a workspace (it connects, wakes, or comes back after the relay dropped), it asks LibraOS Engine's server for the workspace's key with the new `gateway` machine action: the same path as Connect and Wake in core#2069 (a key named for the workspace, made with the workspace's own sign-in this computer kept, handed in on stdin, its id kept so Disconnect and Remove revoke it), then the server inside starts again with the agents. It never asks for a new sign-in; when one is needed it says so and why. A server with a key, handed earlier or the person's own, gets none. A workspace running a thread is left alone until the next reach or a Send, since its server restarts.

On a Cloud workspace that lacks them, the composer offers this computer's Gateway agents with the models this computer's Gateway lists (configured from this computer's settings, so they are enabled there). Choosing one and sending queues the message, gets the workspace its key, waits for its LibraOS models, then sends with the chosen model; a Run on or Wake resend goes the same way. Nothing falls back to another model; a failure says why, with Retry. Run on no longer connects a held workspace again for a LibraOS model. The model picker's "not signed in" note for Claude Code or Codex on a Cloud workspace says the workspace needs that sign-in (a subscription signs in per machine), and its action opens it there.

Ours (no upstream counterpart):

- `apps/server/src/agentd/AgentdWorkspaceSessions.ts` (+ test), `packages/contracts/src/agentd.ts` — the `gateway` machine action and its answer. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/agentd/cloudGateway.tsx`, `cloudGateway.logic.ts` (+ test) — the borrowed agents and settings, the Send that gets the key first, the app-wide keeper, the Cloud sign-in note.
- `apps/web/src/components/agentd/AgentdWorkspaceRoutesCleanup.tsx`, `cloudRun.ts`, `cloudWake.ts` — mount the keeper; Run on uses a held workspace as it is; `reconnect` exported. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/agentd/AgentdWorkspaceAccess.browser.test.tsx` — the routes cleanup case stubs the keeper, whose imports read state this file mocks away.

Upstream files changed:

- `apps/web/src/components/ChatView.tsx` — a Cloud workspace's providers and settings include the borrowed Gateway agents; Send, Run on and Wake resends go through the key step, with its banner. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ModelPickerContent.tsx` — the Cloud workspace's own copy and action label for a provider that isn't signed in. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/ChatView.runOnCloud.browser.test.tsx` — a held workspace is used as it is for any model; the key store is reset between cases. The picker, send and keeper cases are in `ChatView.cloudGateway.browser.test.tsx` (ours), in a page of their own. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json` — the new copy in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

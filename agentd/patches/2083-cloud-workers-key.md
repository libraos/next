# 2083 — A Cloud workspace's background workers run on its LibraOS key (core#2083)

A woken Cloud workspace read **Cloud · Setup required**: its chats ran on the LibraOS key this app handed its server (core#2069, core#2078), but LibraOS Engine inside was never given a model for its own workers, so its check said they had no credentials, and the panel showed Engine's raw error and shell steps (`claude auth login`, `export ANTHROPIC_API_KEY`, `init --model-key`, `config.toml`) a person can't take in a Cloud workspace.

Where the app hands a workspace its key (Connect, Wake, the `gateway` machine action), it now first asks Engine whether the workers inside have a model (`workspace check NAME model-key`: a usable key file, or a Claude or Codex sign-in). When they don't, the same key goes to them through Engine's own `workspace set NAME model-key`, on stdin only; Engine keeps it as a mode-600 file inside and names it for its Claude and Codex workers at LibraOS's model API. Both run on one key: a server that holds a key handed earlier gets the new one too (and restarts, as on Connect), and the old one is revoked. A key's id leaves the record only once Console confirms it revoked (`oldGatewayKeyIds` keeps a replaced or taken-back key until then), so Disconnect and Remove revoke it when that first try failed; a workers key Engine may have kept without answering is cleared at once, or marked for Disconnect to clear. A key Console refuses to revoke, or one a sign-in that ran out still names, outlives the host's record: it moves to a list of its own (`libraos-workspace-keys-left`) before that record goes, so Remove's answer names it (`gatewayKeysLeft`), and the Workspaces page's cleanup notice names it after a restart too, by its name and the first characters Console showed (`gatewayKeyHints`), with a link to the API keys page, until the person chooses **It’s revoked**. A server with the person's own key keeps it; only the workers get a key, which this computer revokes like the server's. Workers with a key or sign-in of their own are left alone. The record notes that the workers run on the key (`workersKey`), so **Disconnect** and **Remove** have Engine take out what it set (`workspace set NAME model-key --clear`) beside the key's revocation; a saved workspace can't be reached then, and its file keeps the revoked key.

On a Cloud workspace the **Background workers** panel (the sidebar row and its status lines, which Settings → Workers shows too, and Hand to a worker's notice) shows plain sentences only: no command, no Engine detail. When its workers have no model, **Set up workers with your LibraOS key** runs the same `gateway` step and reads Engine's checks again; elsewhere than the computer that connected the workspace it says to set them up there. Other machines keep today's panel.

`init --model-key` was not used: it refuses a config that already has `[dispatch]` or `[gateway]` and re-runs Engine's whole setup, and has no way to clear. `workspace set … model-key` writes the same `[dispatch]` settings through `config set`, waits for the workspace's open or wake, and clears only what it set.

Ours (no upstream counterpart):

- `apps/server/src/agentd/AgentdWorkspaceSessions.ts` (+ test), `agentdWorkspaceMachine.ts`, `workspaceRelay.ts`, `relay/testRelay.ts` — the workers' check, set and clear around the key; `workersKey`, `oldGatewayKeyIds` and `gatewayKeyHints` in the record; the keys left.
- `packages/contracts/src/agentd.ts` — `workers` on the `gateway` answer; `gatewayKeysLeft` on Remove's, `gatewayKeys` on `cleanup`'s.
- `apps/web/src/components/agentd/AgentdWorkspaceCleanupNotice.tsx`, `AgentdPageWorkspaces.tsx` (+ browser test) — the keys left, on Remove's outcome and in the cleanup notice.
- `apps/web/src/components/agentd/cloudWorkers.tsx` (new) — which machine is a Cloud workspace (moved from `cloudGateway.tsx`), and the "Set up workers" step.
- `apps/web/src/components/agentd/WorkerReadiness.tsx`, `AgentdIndicator.tsx` (+ browser test), `taskPlan.tsx`, `cloudGateway.tsx` — the Cloud panel's plain text and action.
- `docs/user/workspaces.md` — the workers' key, and what Disconnect takes out.

Upstream files changed:

- `apps/web/src/i18n/translations/*.json` — the new copy in every locale.

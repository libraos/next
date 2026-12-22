# 2138 — A workspace on the person's own gateway takes its models there (libraos/core#2138)

A cloud workspace opened on the person's own computing gateway (Settings → Workspaces → Use your own gateway) was handed a LibraOS Console key and LibraOS Gateway agents at api.libraos.com, so its threads failed or would have been billed to the wrong account. LibraOS Engine's `workspace list --json` says which provider a workspace was opened with (`provider` `gateway`; a newer Engine also names `model_gateway`), which a later change of the setting does not touch. For such a workspace, connecting, waking and the gateway action make no Console key: they run `relay workspace model-gateway` inside, which writes a marker (never a key). The server inside then keeps a gateway of its own under the fixed id `workspace` at the address and with the key LibraOS Engine names for its workers there (`~/.config/libraos/workspace-model-key`), looks at that file every 30 seconds so a key Engine replaces at an open, wake or new (and after a save and wake, or a restart) reaches the agents, drops a LibraOS key an earlier build handed in, and points new threads at a Claude model on its Claude Code (else GPT on Codex) when no default the person chose is still there. A key file of the person's own and any gateway added by hand stay as they are. A workspace connected to its own gateway by 0.9.2 or earlier moves over at its next connect or wake: its server restarts without the handed key (Pi's saved sessions stay), Engine's workers drop the Console key this computer set, and that key is revoked through the record's existing bookkeeping. A workers key set since, in Machines or with Engine's own command, is in the same file inside and stays: only a key that starts with a hint the record keeps of one this computer gave is cleared. The web no longer lends such a workspace this computer's LibraOS agents once it lists its own gateway's, and says in plain words what is missing when those haven't appeared.

The picker's default agent for a custom gateway's model took a bare id (`claude-haiku-5-5`) as having no maker, so Claude rows ran on opencode, or on Codex when only Claude Code and Codex were ticked. A bare id's family now names its maker: Claude Code for Claude, Codex for GPT, Antigravity for Gemini. An agent the gateway refuses a model lists no row for it (core#2122), so it is never the default.

Ours (no upstream counterpart):

- `packages/contracts/src/agentd.ts` — `ownGateway` on a listed workspace; the gateway answer's `workspace` and `restarted`.
- `apps/server/src/agentd/agentdWorkspaces.ts` (+ test) — reads `provider` and `model_gateway`.
- `apps/server/src/agentd/agentdWorkspaceMachine.ts` — `modelGatewayCommand`.
- `apps/server/src/agentd/AgentdWorkspaceSessions.ts` (+ test) — the own-gateway step on connect, wake and the gateway action, and the move from a handed Console key.
- `apps/server/src/agentd/relay/workspaceHostCli.ts` — `relay workspace model-gateway`.
- `apps/server/src/agentd/WorkspaceModelGateway.ts` (+ test) — the marker, the inside server's sync from Engine's route, and the default model.
- `apps/server/src/gateway/CustomGateway.ts` (+ test) — `syncWorkspace` under `WORKSPACE_GATEWAY_ID`; `add`'s body shared as `addNew`.
- `apps/server/src/gateway/gatewaySetup.ts` — `withCustomGatewayKey`.
- `apps/server/src/gateway/LibraosGateway.ts` (+ test) — `dropHandedKey`; `removeLocal`'s key part shared as `removeKey`, which keeps Pi's directory for `dropHandedKey`.
- `apps/web/src/components/agentd/modelPickerGateway.ts` — a bare id's maker by its family; Gemini's agent is Antigravity.
- `apps/web/src/components/agentd/cloudGateway.logic.ts` (+ test), `cloudGateway.tsx`, `cloudWorkers.tsx` — no LibraOS agents lent to a workspace on its own gateway, and its answers' copy.
- `apps/web/src/i18n/translations/*.json` — the new copy, in every language.
- `docs/user/workspaces.md`, `docs/user/welcome-page.md` — what such a workspace's models are, and a gateway model's default agent.

Upstream files changed:

- `apps/server/src/server.ts` — provides `WorkspaceModelGateway.layer`.
- `apps/web/src/components/chat/ModelPickerContent.tsx` — passes a gateway row's id to `gatewayAgentRank`.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — a company gateway's bare Claude, GPT and Gemini ids run on their maker's agent.

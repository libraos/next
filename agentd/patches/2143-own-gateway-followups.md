# 2143 — Follow-ups to a workspace on its own gateway (libraos/core#2143)

- **Disconnect and Remove ask whose key the workers hold before they clear it.** They went by this computer's record that it had set one. When the clear failed as a workspace moved to its own gateway, that record stayed, and a key the person set in Machines since was deleted. The key file inside is now compared, there, with the first characters of the keys this computer gave: its own key goes, any other stays, and so does one that can't be read, or whose home folder can't be found. While the workers may hold a key this computer gave, the record keeps those characters, also once the key is revoked.
- **A new LibraOS key for a workspace never replaces a workers key the person set.** The same question is asked before one goes in, and the key it replaces isn't revoked while the workers may still run on it.
- **A server inside that couldn't keep its gateway is an error on Connect and Wake too**, as it was for the gateway action. Nothing is started on the route it had before; a first connection is taken back.
- **Workers get the gateway's key right after LibraOS's is cleared.** LibraOS Engine puts none in while it sees another key, so it is asked (`renew-key`) once that key is out, and again later while the workers have none.
- **An older server still running gives way to this version** on Connect, Wake and the gateway action, with no chat running there: it can't read the gateway's marker. It goes before this version's CLI is installed, which would replace that server's own and can't migrate the database it uses. With a chat running, nothing there is touched: Connect pairs with that server, a first connection asks to wait for the chat, and a later Connect, Wake or gateway action replaces it.
- **A key rotation that fell short runs again.** The key is stored last, since a stored key says the agents have it.
- **A rotation, and a rename or model refresh, keep what the person added** to a gateway's agents: variables, opencode settings, Codex arguments.
- **New threads' default is never an agent that is off**, and is a Gemini model on Antigravity when the gateway offers no Claude or GPT model.

Ours (no upstream counterpart):

- `apps/server/src/agentd/agentdWorkspaceMachine.ts` (+ test) — `workersKeyHeldCommand`.
- `apps/server/src/agentd/workspaceRelay.ts` — a revoked key's hint stays while the workers may hold it.
- `apps/server/src/agentd/WorkspaceModelGateway.ts` (+ test) — shares the key file's name and the hint's length; the default model.
- `apps/server/src/agentd/AgentdWorkspaceSessions.ts` (+ test) — `heldWorkersKey`, `clearGivenWorkersKey`, `askEngineForKey`, `replaceForOwnGateway`, and the unkept marker.
- `apps/server/src/gateway/CustomGateway.ts` (+ test) — `syncWorkspace` stores the key last.
- `apps/server/src/gateway/gatewaySetup.ts` — `withCustomGatewayKey` and `withCodexConnection` keep the person's additions.
- `docs/user/workspaces.md` — a model key the person set stays on Disconnect.

Upstream files changed: none.

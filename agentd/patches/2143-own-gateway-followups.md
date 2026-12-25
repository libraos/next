# 2143 — Follow-ups to a workspace on its own gateway (libraos/core#2143)

- **Disconnect and Remove ask whose key the workers hold before they clear it.** They went by this computer's record that it had set one. When the clear failed as a workspace moved to its own gateway, that record stayed, and a key the person set in Machines since was deleted. The key file inside is now compared, there, with the first characters of the keys this computer gave: its own key goes, any other stays, and so does one that can't be read. While the workers may hold a key this computer gave, the record keeps those characters, also once the key is revoked.

Ours (no upstream counterpart):

- `apps/server/src/agentd/agentdWorkspaceMachine.ts` — `workersKeyHeldCommand`.
- `apps/server/src/agentd/workspaceRelay.ts` — a revoked key's hint stays while the workers may hold it.
- `apps/server/src/agentd/WorkspaceModelGateway.ts` — shares the key file's name and the hint's length.
- `apps/server/src/agentd/AgentdWorkspaceSessions.ts` (+ test) — `clearGivenWorkersKey`.

Upstream files changed: none.

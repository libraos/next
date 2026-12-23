# 2174: follow-ups to Continue in Cloud

What was left after [2172](2172-continue-in-cloud.md).

Upstream files:

- `apps/server/src/orchestration-v2/runtimeLayer.ts`: workflows take the shared `layerPeerCalls`.
- `apps/server/src/server.ts`: the same for clients, agents and moves; `layerServer` is exported for a test of this wiring.

What to know before changing it:

- **One instance of the links and of the calls over them.** Layers memoize by reference and the first one built wins. The runtime built `PeerLinks` and `PeerMcpClient` without the relay, so in the real server no chat could move, while every test with its own layers passed. Both now come from `apps/server/src/agentd/relay/peerLayers.ts`, and a test in `WorkspacePeerLink.test.ts` builds the server's own layer and calls a workspace through it.

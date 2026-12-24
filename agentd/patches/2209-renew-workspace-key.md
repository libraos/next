# 2209: a running workspace whose model key ended gets a new one

libraos/core#2209: a workspace on the person's own or company gateway takes its models by a key made with their company key. A sign-out, a switch of team or a plan switched off ends both. A workspace that keeps running then lists no models, or has its calls refused, and nothing asked LibraOS Engine for a new key until it was saved and woken.

The server's action `renewKey` runs `workspace renew-key NAME --json` (libraos/core#2208). It has two callers:

- **The app, before it waits for the workspace's models** (`renewOwnGatewayKey` in `ownGatewayDefault.ts`), once per wait. Retry is a new wait.
- **The server, after LibraOS Engine took a new company key** (`renewKeys` in `companyWorkspaces.ts`), once for each running workspace on that gateway. This also reaches a workspace that still lists its models.

What a reader of the code would not guess:

- **No answer of Engine's is shown.** An older Engine without the command, a busy one and a key that still works all leave the wait, and its message, as they are.
- **Engine decides whether a key is needed**, by the gateway's list of live keys. The app can't tell a missing key from a slow start, so it asks in both cases.
- **It is refused while an account's key is leaving Engine**, as an open is: the new key would be made with that account's.
- **The list is read again for two minutes after a new company key**, as the one Engine kept can be from before it. A workspace already asked for isn't asked for again, also when Engine refused.
- **The workspace's server looks at its key file every 30 seconds**, so the models can come that much after the key.

Ours (no upstream counterpart):

- `packages/contracts/src/agentd.ts`: the action and its answer.
- `apps/server/src/agentd/agentdWorkspaces.ts`, `AgentdWorkspaceSessions.ts`, `companyWorkspaces.ts` (+ tests), `AgentdBridge.ts`.
- `apps/server/src/gateway/LibraosGateway.ts` (+ test): `newCompanyKey`.
- `apps/web/src/components/agentd/ownGatewayDefault.ts`, `cloudGateway.tsx`, `cloudSwitch.ts`.
- `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx`: the sends in the app.
- `docs/user/workspaces.md`.

Upstream files changed:

- `apps/web/src/i18n/translations/*.json`: the message when the models still don't come, in every language.

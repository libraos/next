# Refresh provider status reads custom gateways' model lists

- `apps/server/src/ws.ts`: a refresh of every provider with `refreshModels` also re-reads each custom gateway's model list, as it already did for the LibraOS Gateway and for a single gateway's agent. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.test.ts`: the provider-manager refresh test checks that custom gateways are refreshed too, and not without the manage scope. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Before, Settings → Providers → Refresh provider status and Update all left a custom gateway's agents (Pi, Claude, Codex, opencode) on the model list from when the gateway was added or last refreshed by itself (#573). A gateway that cannot be read keeps its last list and is logged, so one down gateway does not fail the whole refresh.

# Signing in stands when the Gateway is down; a development run can move the Gateway

Signing in made a Gateway key and then asked the Gateway for its models (`GET /v1/models`). Any
failure there, even a 502, revoked the key and undid the sign-in. During a Gateway outage nobody
could sign in, so nobody could see their plan, team or workspaces. Now a Gateway that is
unavailable (network error, timeout, 429, 5xx or an unreadable list) leaves the sign-in standing.
The key and the account are kept. The models are unknown, which is not the same as empty: no
Gateway agent is added and no default agent is chosen, and Settings says the Gateway did not
answer. The server asks again every 30 seconds, and on a provider refresh or at the next start.
A marker file in the state directory keeps that across restarts. When the Gateway answers, the
server adds the Gateway agents for every provider, and the person does not need to restart or sign
in again. A refused key (401/403) still fails the sign-in and revokes the key. A pasted key still
has to be checked at the Gateway before it is kept.

The server checks the key revision again before using a model response. Signing out or changing
keys can proceed while a model request waits. Replacing a key still restarts the Gateway Claude
agent, including when the new key's models are unknown. The next turn launches with the new key.

Console can rate-limit registering this computer for remote access or revoking an unused Cloud
Workers key. Those operations retry in the background on sign-in with up to three retries and
honor `Retry-After` up to 30 seconds per wait. Signing out or shutting down cancels the retries.

`LIBRAOS_DEV_CONSOLE_ORIGIN` moved the Console only. A development sign-in therefore sent its test
key to `https://api.libraos.com`, which refused it, so the sign-in always failed. A run from source
now also reads `LIBRAOS_DEV_GATEWAY_ORIGIN`, and the Vite dev server reads
`VITE_LIBRAOS_DEV_GATEWAY_ORIGIN`. These follow the same rules and refusals as the Console override
(https, or http on loopback), and packed and built apps ignore them. Every check that compared an
endpoint with `LIBRAOS_GATEWAY_ORIGIN` now calls `libraosGatewayOrigin()`. The server refuses to
start when only the Console is overridden, and the message names the missing variable. LibraOS
Engine is set up with `init --model-base`. A development Console never gets a Cloud Workers key.
Steps: [docs/operations/06_local-libraos-console.md](../../docs/operations/06_local-libraos-console.md).

Ours: `apps/server/src/gateway/LibraosGateway.ts`, `consoleOrigin.ts`, `gatewaySetup.ts`,
`gatewayKeyModels.ts`, `claudeGatewayKey.ts`, `apps/server/src/agentd/GatewayMcp.ts`, See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
`claudeBillingFailure.ts`, `packages/contracts/src/libraosGateway.ts`,
`apps/web/src/components/agentd/libraosConsole*.ts`, `claudeEndpoint.logic.ts` and
`apps/web/src/components/onboarding/ConnectEndpointScreen.tsx`.

## Upstream files changed

- `apps/server/src/server.ts`: applies the development origins before any layer is built, so provider probes recognize the moved Gateway. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/provider/ProviderRegistry.ts`: compares with `libraosGatewayOrigin()`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/provider/codexModelCatalog.ts`: compares with `libraosGatewayOrigin()`.
- `apps/server/src/provider/Drivers/ClaudeHome.ts`: compares with `libraosGatewayOrigin()`.
- `apps/web/src/modelSelection.ts`: compares with `libraosGatewayOrigin()`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/vite-env.d.ts`: the type of `VITE_LIBRAOS_DEV_GATEWAY_ORIGIN`.
- `apps/mobile/src/lib/modelOptions.ts`: compares with `libraosGatewayOrigin()`. Mobile has no override, so it keeps LibraOS's own. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/client-runtime/src/providerSubProviders.ts`: compares with `libraosGatewayOrigin()`.
- `apps/web/src/i18n/translations/*.json`: the Settings line saying the Gateway did not answer, in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

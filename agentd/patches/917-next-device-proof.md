# cloud#917 — LibraOS agents reach the Gateway through a loopback relay with a device proof

Next's server keeps the LibraOS key. Claude Code, Codex, opencode, Pi and Antigravity · LibraOS get the address of a relay on `127.0.0.1` (a random port, new each run) and a token of their own (`lnr_` + 32 random bytes) instead of the key. The relay takes only a live token, compared in constant time, and only from loopback; swaps it for the connected key in the agent's own style (`x-api-key`, `Authorization: Bearer`, `x-goog-api-key` or Gemini's `?key=`); adds `DPoP: <proof>` (RFC 9449, ES256, `htm`, `htu` without query, `iat`, `jti`, `ath` of the key as sent); passes every other header through; streams both ways without buffering or a timeout of its own; and forwards only `/v1/messages`, `/v1/messages/count_tokens`, `/v1/responses`, `/v1/chat/completions`, `/v1/models` and `/v1beta/models/…`, anything else 404.

A token lives as long as its agent: Codex, opencode, Pi and Antigravity · LibraOS get one when their instance starts and lose it when it ends (a sign-out, a new key, a settings change or the server stopping); each Claude Code instance has one, sent by each launch that would have sent the connected key, including a Claude configured by hand at the Gateway. A Claude whose managed settings name the endpoint cannot be pointed at the relay, so it keeps getting the key, as before. Without a running relay the agents get the key as before.

Each LibraOS sign-in makes a P-256 key in the server's secret store (`libraos-device-proof-key`, beside the device sign-in) and binds it with `POST {console}/v1/device/proof-key`, the sign-in's token and a proof made by the key. A sign-in from an older build binds its kept key at the first start. Until Console has bound it, or when Console bound another key first (409, after this computer's data was reset), the relay forwards without a proof, and LibraOS settings say "Sign in to LibraOS again to keep your plan's rate in LibraOS agents." Signing out removes the key.

Not here: a Run on Cloud workspace's server runs the relay too, but its key was handed in and its sign-in stays on the computer that connected it, so it binds no proof key yet. LibraOS Engine workers that read the key from a file (`apps/server/src/agentd/cloudKeyFile.ts`) are out of scope.

Ours: `apps/server/src/gateway/relayRoute.ts`, `libraosModelRelay.ts`, `libraosRelayAgents.ts`, `deviceProofKey.ts` and their tests; `LibraosGateway.ts`, `claudeGatewayKey.ts`, `gatewayKeyModels.ts`, `gatewaySetup.ts` and `piGatewayAgent.ts` (bind, route Claude launches, map the relay's address and tokens back to the Gateway and its key for the model lists, point Pi's models.json at the relay); `packages/contracts/src/libraosGateway.ts` (`proofKeyTaken`); `apps/web/src/components/onboarding/ConnectEndpointScreen.tsx` and the web catalogs (the notice).

## Upstream files changed

- `apps/server/src/server.ts` — Runs the relay's layer below provider hydration, merged with the installation gate's so the pipe stays within its arity.
- `apps/server/src/provider/ProviderInstanceRegistryHydration.ts` — Wraps the built-in drivers with `withLibraosRelay`.
- `apps/server/src/provider/Drivers/ClaudeDriver.ts` — Mints the instance's relay token; launches send it where they sent the connected key.
- `apps/server/src/provider/CodexProvider.ts` — The relay's address reads as the Gateway's for Codex's originator and its reported endpoint.
- `apps/server/src/provider/antigravityAuthSupport.ts` — The relay's address counts as the Gateway's in the LibraOS key check.

# Antigravity worker and custom gateways that run Antigravity

LibraOS Engine v0.1.39 runs Gemini models only in Antigravity (`new --worker antigravity`). Next can now pick Antigravity as the worker tool for Hand to a worker and Start task. A custom gateway in Both format can also add "Antigravity · <name>".

- **Worker tool.** `antigravity` is an `AgentdWorkerTool`. Its capabilities come from Engine's `workertool_antigravity.go`: `sandbox: false` (agy has none, so Engine refuses a role's sandbox or network), `commandRules: "deny"` (worker-acp refuses each permission request that a block rule covers, and refuses ask rules), `permissionBridge: false` (there is no hook; worker-acp answers instead). These are the same values as opencode's. Engine installs nothing into agy, so no Skills directory is checked for it. The team-node switch does not offer it, because Engine runs Antigravity only through its own gateway proxy and never as a bare command. Its readiness check is Engine's `antigravity-gateway`.
- **Custom gateway.** In Both format the gateway is also taken to serve Gemini's own API at its origin (agy adds `/v1beta`). With Antigravity checked, it gets `gw-<id>-antigravity` from the existing `antigravityGatewayInstance`: `GOOGLE_GEMINI_BASE_URL` = origin, and the key as the secret `apiKey` setting (`gemini-api-key`). Anthropic and OpenAI format gateways offer no Antigravity. The driver refuses to launch a custom gateway's key when `GOOGLE_GEMINI_BASE_URL` is missing, so a policy that strips it cannot send the key to Google. The user's own Antigravity instance and `~/.gemini` are not touched: the instance has its own Gemini profile.

Ours (no upstream counterpart):

- `packages/contracts/src/agentd.ts` — `antigravity` worker tool and its capabilities.
- `packages/contracts/src/customGateway.ts` (+ test) — Antigravity among Both's agents and instance ids. Its worker URL is the origin. Its catalog is agy's own.
- `apps/server/src/gateway/gatewaySetup.ts` (+ test) — custom shape `geminiBase`, `gw-<id>-antigravity` id, rename label.
- `apps/server/src/gateway/CustomGateway.ts` (+ test) — lists the Antigravity agent.
- `apps/server/src/agentd/{AgentdBridge.ts (+ test), agentdJson.ts, AgentdTeamNode.ts, skillCatalog.ts, workerGatewaySetting.ts}` — the worker tool where it is switched on.
- `apps/web/src/components/agentd/{startTask.logic.ts (+ test), StartQueuedTaskMenu.tsx, WorkerReadiness.tsx, WorkerGatewaySettings.tsx, WorkerCapabilityNote.tsx, ThreadTaskCard.tsx, agentdVisibility.logic.ts, workerGateway.logic.ts (+ test)}` — the same, in the UI.
- `apps/web/src/components/onboarding/{CustomGatewayForm.tsx (+ browser test), CustomGatewayList.tsx, ConnectEndpointScreen.tsx}` — Antigravity checkbox and copy.
- `apps/{web,mobile}/src/i18n/translations` — generated catalog for the new copy.

Upstream files changed:

- `apps/server/src/provider/antigravityAuthSupport.ts` (+ test) — `antigravityGatewayKeyIssue` also refuses a custom gateway's key when no `GOOGLE_GEMINI_BASE_URL` is set.
- `knip.jsonc` — `apps/web` ignores `gt-i18n`. Since b77f46b no web file imports it, but `gt generate` there scans shared code that does. Without this, `check:changed` fails on any code change.

# 2122 — A company gateway's models reach only the agents it lets use them (libraos/core#2122)

A Custom endpoint that is a Computing Gateway (format Both) gave every agent every model, so the picker offered "Codex · Company gateway" for a Claude model, even as the default source, and the gateway refused it (403 `agent_not_allowed`). When the gateway's models are listed (add, refresh, and once at start for a gateway saved before this read), the server now also reads `GET /v1/coding-agents` and which models Gemini's own API serves (`endpoints` in `/v1/models`, else `GET /v1beta/models`). A model held to agents (`subscription_held_to`, or `coding_agent_rule_held_to` while the rule is on) goes only to them; a model only Gemini's own API serves goes only to Antigravity; any other model to Claude Code, Codex, opencode and Pi. Each agent's list holds only its share, so the picker, Settings and mobile need no rule of their own. An endpoint without these reads keeps today's lists. Embedding and reranker models (Engine's `chat: false`, else an id naming embed, rerank or `bge-`) stay out of every agent's list, LibraOS Gateway's included. A custom gateway's Antigravity lists the gateway's Gemini models in place of agy's own, starts connected with the gateway's key (no **Connect** step; a missing agy still shows Install), and sends a gateway model agy does not list as an unlisted value. Search matches a raw id by the readable name the picker shows, so "Haiku 5.5" finds `claude-haiku-5-5`.

Ours (no upstream counterpart):

- `packages/contracts/src/customGateway.ts` (+ test) — `modelAgents` on the saved gateway, `customGatewayOffers`; `listsGatewayCatalog` now counts a custom gateway's Antigravity.
- `apps/server/src/gateway/gatewaySetup.ts` (+ test) — the non-chat filter, the coding agents, Gemini endpoint and Gemini list parsers, `customGatewayModelAgents`, the per-agent split and Antigravity's list; `customGatewayModels` joins the agents' shares.
- `apps/server/src/gateway/gatewayKeyModels.ts` — `askCodingAgents`, `askGeminiModels`; the model answer carries the Gemini endpoints.
- `apps/server/src/gateway/CustomGateway.ts` (+ test) — reads and saves the agents on add and refresh, splits Pi's models.json, reads older gateways once at start.
- `docs/user/welcome-page.md` — which agent a company gateway's model is offered with.

Upstream files changed:

- `apps/server/src/provider/AntigravityProvider.ts` (+ test) — `gatewayModels`: listed in place of the session's, the key taken as connected.
- `apps/server/src/provider/Drivers/AntigravityDriver.ts` — passes a gateway instance's `customModels` as `gatewayModels`.
- `apps/server/src/provider/acp/AntigravityAcpSupport.ts` (+ test) — `offered`: a model the provider offers that agy does not list is set as an unlisted value.
- `apps/server/src/orchestration-v2/Adapters/AntigravityAdapter.ts` — passes the snapshot's models as `offered`.
- `packages/client-runtime/src/modelSearch.ts` (+ test) — a raw id's readable name is searched with the name's weight.
- `apps/mobile/src/lib/modelOptions.ts` (+ test) — a custom gateway's Antigravity, now a gateway list, still accepts agy's default alias.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — a company gateway's Claude model offers only Claude Code from its Codex, and search finds it by its readable name.

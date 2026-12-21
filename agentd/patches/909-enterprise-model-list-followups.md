# 909 — Enterprise model lists: follow-ups from the next#624 review (libraos/cloud#909)

Follow-ups to #903 (`903-enterprise-model-lists.md`). Without Console's `"enterprise"` field nothing changes.

- **Plan changes.** A plans read keeps a changed plan at once, for the key it was read for, and the refresh it starts does not ask Console again, so the balance names the plan while the lists are rewritten and a failed second request loses nothing. The web reads the balance again when the plan changes. A marker that failed to write is written at the next answer.
- **Outages and keys.** An upgrade seen at a start the Gateway does not answer splits the saved lists (Claude Code, Codex, opencode's inline config, Pi's config and models.json). opencode sending a key of its own keeps that key's models unsplit. A workspace handed another key forgets the last key's plan; the same key keeps it across a restart.
- **Old threads.** A Pi or opencode session's raw `agent_not_allowed` error is worded as its failed turn, so the thread keeps the code and "Start a new thread in the matching agent." Mobile names the agent that runs the model instead of blaming the key. On web and desktop a new draft whose model the agent no longer runs on Enterprise (a project default saved before) asks for another choice before it sends.
- **New team.** An Enterprise owner keeps New team when Console gives no team summary and no `can_open_team`.

Ours (no upstream counterpart):

- `apps/server/src/gateway/LibraosGateway.ts` (+ test) — plan kept on the plans read; marker write retried; saved lists split in an outage.
- `apps/server/src/gateway/gatewaySetup.ts` — `withEnterpriseSavedModels`, `savedLibraosPiModels`; opencode's own key unsplit.
- `apps/server/src/gateway/handedGatewayKey.ts` — another handed key removes the plan marker.
- `apps/server/src/agentd/agentNotAllowedFailure.ts` (+ test) — `withAgentNotAllowedSession`.
- `apps/web/src/lib/libraosGatewayState.ts` — the balance is read again when the status's `enterprise` changes.
- `packages/contracts/src/libraosGateway.ts` — `libraosEnterpriseAgent`, `libraosEnterpriseRefuses`, shared by web and mobile.
- `apps/web/src/components/agentd/cloudGateway.logic.ts` (+ test), `useEnterpriseDraftModelBlock.ts` — the new draft's send block; the Gateway status is read only for such a draft.
- `apps/web/src/components/agentd/libraosTeams.logic.ts` (+ test) — `canOpenTeam`'s fallback takes Enterprise as Team.
- `docs/user/teams.md` — Team or Enterprise can open a team.

Upstream files changed:

- `apps/server/src/orchestration-v2/ProviderEventIngestor.ts` — a session update's last error passes through `withAgentNotAllowedSession` before it is stored (one call, beside the 903 hook). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/lib/modelOptions.ts` (+ test) — a Claude or GPT model the Enterprise split moved off a LibraOS agent, that its own agent still lists, says to start a new thread there instead of blaming the key. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/i18n/translations/*.json` — the new mobile message. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ChatComposer.tsx` — a new draft whose LibraOS model Enterprise refuses can't send until another model is chosen (one hook call joined to the provider send-block reason). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json` — the new web message. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

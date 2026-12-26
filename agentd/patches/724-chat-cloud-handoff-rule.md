# 724: under Cloud Workers first, the chat agent hands code changes to a worker

With the account's **Run tasks on** set to **Cloud Workers first** and the thread's checkout on GitHub, each message a person sends in a top-level thread carries a `<run_tasks_on>` block after their words, as an output schema's instructions already do. It replaces "Ordinary coding tasks need no AgentD tools": every request whose outcome is a code change in the repository, tiny edits included, goes to the agentd MCP tool `handoff_offer` with `to=any`, `where=auto`, the checkout, Engine's default worker (Claude Code or Codex), Settings → Workers → Default budget, and a check when the repository's test command is known (else `no_check`); never `publish=none`. A follow-up builds on the earlier task's branch (`parent`, the branch named in the goal). The agent doesn't ask, says in one line in plain words where the task runs and its cap, and ends its turn without waiting. It replies in the language of the person's message, never shows the task id, field names or route codes, and gives no git, commit or push advice the person didn't ask for: the block is English, which otherwise pulls the reply into English. Questions, review, planning, work that needs this machine and anything the person says to do here stay local; a person's own choice of where wins.

The block rides on each turn, not on the session's system prompt, so every provider gets it the same way and a changed setting holds from the next message. When the setting goes back to This machine, the next message carries one line saying so; after that the text is today's. Child (delegated) threads and messages the app sends itself (continuations, task ends) get no block.

`apps/server/src/agentd/cloudHandoffRule.ts` decides it: cloud only when Engine places tasks (`--where`), Engine's route block says `auto`, the LibraOS sign-in's setting (when Next is signed in) isn't `local`, and Engine names a GitHub origin for the checkout. The account is read through Engine's `cloud balance` and Console's balance, each cached for 30 seconds; a failed or slow read keeps today's text, and a turn never fails for it.

The Default budget row now also saves its value in the primary environment's server settings (`agentdDefaultBudget`), where the rule reads it; Hand to a worker still reads the copy kept on the client. Until the person saves the row once, the server uses the default (60m,$5).

## Upstream files changed

- `packages/provider-core/src/server/orchestrationInstructions.ts`: `runTasksOnInstructions`, the block's text (and tests). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/orchestration-v2/ProviderTurnStartService.ts`: append the block to a person's message in a top-level thread, read through an optional `CloudHandoffRule`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/server.ts`: provide `CloudHandoffRule` to the orchestration runtime. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/settings.ts`: `agentdDefaultBudget` in the server settings and their patch. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Ours: `apps/server/src/agentd/cloudHandoffRule.ts` (and test), `apps/server/src/agentd/AgentdBridge.ts` (`defaultWorker`, without the rest of status), `apps/web/src/components/agentd/WorkersSettings.tsx`.

## Not checked

The rule's wording was not run through `evals/mcp-tool-use` (no model key here). The Engine's `handoff_offer` needs `where` (libraos/core#1549); an older Engine's tool takes no `where`, and the task then runs where Engine's own defaults put it.

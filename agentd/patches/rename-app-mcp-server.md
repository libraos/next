# The app's MCP server is named after the product

Agents see the app's MCP server as `libraos-next`, and its tools as `mcp__libraos-next__<tool>`. Before, both said `agentd-next` ([86](86-rename-agentd-next.md)). Codex's second server is `libraos-next-direct`, and OpenCode 2's is `libraos-next-<thread>`. This holds for every agent the app starts, and for the Hermes Agent and OpenClaw setup steps ([earlier note](mcp-server-name-in-setup.md)).

## What keeps working

- **Permissions a person saved.** `normalizeLegacyAppMcpAllowedTool` now also rewrites `agentd-next` and `agentd-desktop` entries, and entries naming a whole server. Codex approvals saved in the app keep their stored server id, and new ones are saved under it too, so earlier clients still read them.
- **Claude rules.** Claude matches rules by exact name, and the app allows its own tools, so a denied tool would have run under the new name. The app reads `permissions` and `deniedMcpServers` in the settings a launch uses (launch arguments, user, project, local, managed) and adds the same rule under the current name to the session. `--allowedTools` and `--disallowedTools` are rewritten too. A repository's own deny and ask rules are carried over but its allow rules are not, because Claude takes those only from a trusted folder: the person is asked again, and nothing becomes allowed.
- **Pi.** `--tools` and `--exclude-tools` values are rewritten, `+name` and `-name` entries included. Pi matches a session's recorded tools by name and switches on any it has no record of, so a tool switched off under an earlier name came back. The extension reads the record from before the rename and keeps that tool off.
- **Earlier threads.** The earlier names are aliases in the tool resolver, so saved rows keep their titles and icons.
- **OpenCode 2 thread servers.** `libraos-next-<thread>` is matched by its full shape (16 characters, then `_`), in the deny rule, the tool titles and feedback, so a person's own `libraos-next-2` is not taken for one. The earlier names were released with the thread's id in them, which has no fixed length, so their deny rules stay wide.
- **Bridge and deny lists.** The MCP-over-ACP bridge, Antigravity's permission check and Claude's and OpenCode 2's own-server rules accept or deny `agentd-next` as they do `t3-code`.

## An entry in an agent's own config

The app passes its server to each session and never writes an agent's config, and 86 says nothing about these files. An entry named `agentd-next` there was added by the person. The app's server used to replace it, because the names matched. It would now load beside the app's, so the app switches it off for its own sessions and leaves the file alone: Claude (`deniedMcpServers`), Codex (`enabled = false`, only when the entry exists, because a partial one fails the thread), Copilot (`disabledServers`) and OpenCode 1 (`mcp.disconnect`). OpenCode 2 already denies it by rule. For Codex, the entry's tool choices (`enabled`, `enabled_tools`, `default_tools_approval_mode`, `tools`) are carried to the new name, because Codex used to merge them.

`libraos-next` and `libraos-next-direct` are now reserved names. A person's own server already saved under one becomes `my-libraos-next` (then `my-libraos-next-2`) when settings are read, because a reserved name would make the whole file unreadable. That name does not begin like the app's thread servers, so no rule for them can match it. Importing a server an agent calls `libraos-next` picks the same name. Its secret values and sign-in have to be entered again.

## What a person might notice

- A resumed session gets the new server config, and the model calls the tools by the names it is now given. The server does not answer calls to the old names. This is unchanged from [85](85-rebrand-t3-leftovers.md).
- A server added to Hermes Agent, OpenClaw or another app as `agentd-next` keeps working. The server does not check the name.
- Claude hook matchers, and tool lists in agent and skill files, that name `mcp__agentd-next__…` have to be changed by hand. So does a managed Claude `allowedMcpServers` list or a Grok Build team policy that names only `agentd-next`.
- A mobile app from before this change shows plain rows for the new tool names until it is updated.

## Known limits

- Cursor, Pi, Muse and other ACP agents read their own config and give the app no per-session way to switch one server off. An `agentd-next` entry there loads beside the app's server: the agent lists the same tools twice, or shows its own connection error for that entry if its address or token no longer works. The app's tools work either way. Removing the entry ends it.
- In OpenCode 2, a server that a person put in OpenCode's own config as `agentd-next-…` or `t3-code-…` stays denied in the app's threads, as before. The app never picks a `libraos-next-…` name for a person's server. One written there by hand works, except a tool that fits the thread shape, such as `libraos-next-2` with `_` as the tool name's 15th character.

## Kept

- OAuth: the resource is the server's `/mcp` address and holds no server name.
- Names that identify the app as a client (ACP and Antigravity `clientInfo`, Copilot's `clientName`, Claude's `CLAUDE_CODE_ENTRYPOINT`, which people list in a hub's config), the `agentd-next` command alias, the signing account, and the internal icon key.
- OpenCode 2's instruction key stays `agentd-next`, so a resumed session does not hold two copies of the instructions.

## Tests

`t3McpToolPresentation.test.ts` covers the rewrites and aliases. `ClaudeAdapter.test.ts`, `CodexAdapter.test.ts`, `mcpInjection.test.ts`, `mcpExtensionSource.test.ts` and the Copilot, OpenCode and OpenCode 2 adapter tests cover rules and leftover entries. `mcpOverAcpBridge.test.ts`, `runtimeModel.test.ts` and `AntigravityAcpSupport.test.ts` cover the bridge and ACP tool names, and `serverSettings.test.ts` a person's server of the same name.

## Files

- `apps/web/src/i18n/translations/*.json` — regenerated; two new keys, each locale's translation carried over.
- `apps/server/testkit/fixtures/opencode2_fork/opencode_transcript.ndjson` — the server name in the recorded rules.
- `apps/server/src/feedback/FeedbackReport.test.ts` — the server name, or the checks above.
- `apps/server/src/feedback/FeedbackReport.ts` — thread server prefix for both names.
- `apps/server/src/feedback/FeedbackService.test.ts` — the server name, or the checks above.
- `apps/server/src/orchestration-v2/Adapters/AntigravityAdapter.test.ts` — the server name, or the checks above.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.test.ts` — the server name, or the checks above.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts` — carries permission rules to the current name, switches off a leftover entry, accepts the earlier name as the app's own.
- `apps/server/src/orchestration-v2/Adapters/ClaudeStdio.ts` — the earlier name in `deniedMcpServers` does not count as a policy on stdio servers.
- `apps/server/src/orchestration-v2/Adapters/CodexAdapter.test.ts` — the server name, or the checks above.
- `apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts` — both names are the app's own; approvals keep their stored id; a leftover entry is switched off and its choices carried over.
- `apps/server/src/orchestration-v2/Adapters/OpenCode2Adapter.test.ts` — the server name, or the checks above.
- `apps/server/src/provider/AgentContextBudget.test.ts` — the server name, or the checks above.
- `apps/server/src/provider/acp/AntigravityAcpSupport.test.ts` — the server name, or the checks above.
- `apps/server/src/provider/acp/AntigravityAcpSupport.ts` — permission check accepts both names.
- `apps/server/src/serverSettings.test.ts` — the server name, or the checks above.
- `apps/server/src/serverSettings.ts` — a person's server under a newly reserved name gets a free one.
- `apps/web/src/components/mcp/mcpApps.ts` — Hermes Agent steps name `libraos-next`.
- `docs/user/tools.md` — reserved names.
- `evals/mcp-tool-use/run.test.ts` — the server name, or the checks above.
- `evals/mcp-tool-use/run.ts` — the server name.
- `packages/client-runtime/src/toolsSettings.test.ts` — the server name, or the checks above.
- `packages/client-runtime/src/work-log/itemDetail.test.ts` — the server name, or the checks above.
- `packages/contracts/src/agentTools.test.ts` — the server name, or the checks above.
- `packages/contracts/src/agentTools.ts` — reserved names; the name a person's server of the same name gets.
- `packages/contracts/src/settings.ts` — comment: why the stored ids stay.
- `packages/effect-acp/test/fixtures/acp-mock-peer.ts` — the server name.
- `packages/provider-acp/src/server/adapter.ts` — the server name.
- `packages/provider-acp/src/server/mcpOverAcpBridge.test.ts` — the server name, or the checks above.
- `packages/provider-acp/src/server/mcpOverAcpBridge.ts` — serves the current and both earlier ids.
- `packages/provider-acp/src/server/runtimeModel.test.ts` — the server name, or the checks above.
- `packages/provider-acp/src/server/runtimeModel.ts` — recognizes the current and both earlier ids.
- `packages/provider-copilot/src/server/adapter.test.ts` — the server name, or the checks above.
- `packages/provider-copilot/src/server/adapter.ts` — switches off a leftover entry.
- `packages/provider-core/src/server/mcpToolPresentation.test.ts` — the server name, or the checks above.
- `packages/provider-core/src/server/orchestrationInstructions.ts` — the server name from the constant.
- `packages/provider-cursor/src/server/adapter.test.ts` — the server name, or the checks above.
- `packages/provider-cursor/src/server/adapter.ts` — the server name from the constant.
- `packages/provider-muse/src/server/adapter.test.ts` — the server name, or the checks above.
- `packages/provider-muse/src/server/adapter.ts` — the server name from the constant.
- `packages/provider-opencode/src/server/adapter.test.ts` — the server name, or the checks above.
- `packages/provider-opencode/src/server/adapter.ts` — the server name; disconnects a leftover entry.
- `packages/provider-opencode/src/server/v2/adapter.ts` — the thread server name; deny rules for its shape and both earlier names.
- `packages/provider-pi/src/server/adapter.test.ts` — the server name, or the checks above.
- `packages/provider-pi/src/server/mcpBridge.testkit.ts` — a session's recorded tools.
- `packages/provider-pi/src/server/mcpExtension.ts` — the tool prefix; keeps tools off that a session switched off under an earlier name.
- `packages/provider-pi/src/server/mcpExtensionSource.test.ts` — the server name, or the checks above.
- `packages/provider-pi/src/server/mcpInjection.test.ts` — the server name, or the checks above.
- `packages/provider-pi/src/server/mcpInjection.ts` — rewrites earlier names in tool selection arguments.
- `packages/shared/src/t3McpToolPresentation.test.ts` — the server name, or the checks above.
- `packages/shared/src/t3McpToolPresentation.ts` — the constants, aliases and rewrites.

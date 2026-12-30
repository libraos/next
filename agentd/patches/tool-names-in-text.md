# Text for models names the app's real tools

The app's MCP tools have no `t3_` prefix ([85](85-rebrand-t3-leftovers.md)), except the three `t3_widget_*` tools. Syncs brought back text naming seven tools with the prefix, so an agent that followed it looked for a tool its session does not have. All seven exist without the prefix.

Only text changes. Upstream's code comments, recorded transcripts, test names and the legacy names that `t3McpToolPresentation.ts` maps keep the prefix, so they merge unchanged.

`scripts/agentd-tool-names.test.ts` (ours alone) reads the names from the server's toolkits and checks strings, templates and JSX text in `apps` and `packages`, plus `docs/user` and `skills`. It fails on a `t3_` name no tool has: in prose any such name, elsewhere one whose tool exists without the prefix. It does not read comments, tests or fixtures. It runs with the scripts tests, so in CI's full runs, which a sync that changes the lockfile gets on its pull request. After a sync, take the prefix off each name it lists.

## Upstream files changed

- `packages/contracts/src/orchestratorMcp.ts` — a refused or queued send and the `readOnly` description name `pending_request`, `thread_read`, `thread_send` and `queue`.
- `packages/shared/src/sidebarRowLayout.ts` — the layout guide names `theme_read`.
- `docs/user/workflows.md` — the `returns` advice names `submit_output`.
- `skills/t3-workflows/SKILL.md` — the `project` option names `project_list`.

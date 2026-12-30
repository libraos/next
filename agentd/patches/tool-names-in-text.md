# Text for models names the app's real tools

The app's MCP tools have no `t3_` prefix ([85](85-rebrand-t3-leftovers.md)), except the three `t3_widget_*` tools. Syncs brought back text naming seven tools with the prefix, so an agent that followed it looked for a tool its session does not have. All seven exist without the prefix.

Only text changes. Upstream's code comments, recorded transcripts, test names and the legacy names that `t3McpToolPresentation.ts` maps keep the prefix, so they merge unchanged.

`scripts/agentd-tool-names.test.ts` (ours alone) reads the names from the server's toolkits and checks strings, templates and JSX text in `apps` and `packages`, plus `docs/user` and `skills`. It fails on a `t3_` name no tool has: in prose any such name, elsewhere one whose tool exists without the prefix. After a sync, take the prefix off each name it lists.

It does not cover:

- Code comments, regular expressions, and names joined from parts.
- Tests, recorded transcripts, stories, files under a `scripts` directory, and `t3McpToolPresentation.ts`, which maps the old names.
- Files outside those four directories, such as `evals`, `scripts` and `infra`.
- An unknown `t3_` name whose tool does not exist without the prefix either, in a string without spaces, in a file that is not TypeScript, JavaScript or Markdown, or in the three sources that hold shell scripts. It could be a metric, a cookie or a shell function.
- Wrong names without the prefix, and whether a tool behind a flag is on.
- A tool registered outside `toolkits/*/tools.ts`, unless the test names it as it does `tool_call`.

It runs with the scripts tests, so in CI's full runs. A pull request that changes only text in `packages` may not run it until the nightly.

## Upstream files changed

- `packages/contracts/src/orchestratorMcp.ts` — a refused or queued send and the `readOnly` description name `pending_request`, `thread_read`, `thread_send` and `queue`.
- `packages/shared/src/sidebarRowLayout.ts` — the layout guide names `theme_read`.
- `docs/user/workflows.md` — the `returns` advice names `submit_output`.
- `skills/t3-workflows/SKILL.md` — the `project` option names `project_list`.
- `scripts/scenarios/archive-lists-thread-archived-elsewhere.e2e.ts` — calls `thread_organize`; `t3_thread_organize` is not registered. Not run.
- `scripts/scenarios/read-unencoded-delegated-thread.e2e.ts` — calls `thread_read`; `t3_thread_read` is not registered. Not run.

# The MCP tool-use cases use this checkout's tool names

Upstream's app tools carry a `t3_` prefix (`t3_thread_send`); ours do not, except the three `t3_widget_*` tools. Until the 2026-12-09 sync we renamed them in every case line. The 2026-12-20 sync (`9ee6922146f`) took upstream's case files and some of its lines in `run.ts`, and nothing failed:

- 24 of the 400 cases stopped with `unknown prior tool`; 23 for a `t3_` name.
- 118 cases had a check or a mock for a tool no model could call, so a `notCalls` always passed, a `calls` never did, and the mock was not used.
- `run.ts` compared calls with `t3_thread_send` and six other names, so the results and refusals written for those tools did not apply.

Since the server was first renamed (2026-11-19) the runner also did not recognize the server name in Claude's captured template, `t3-code`. Claude models saw the app's captured tools a second time under that name, and a call to one was graded under the last word of its name (`delegate_task` as `task`).

Names are now resolved where a case is decoded, so upstream's case lines merge unchanged. This covers what the model and the graders read, prompts and results included. Another server's tool, a path, the fake world and the notes about a case keep their text, and two keys that name one tool fail the decode. The server name comes from `APP_MCP_SERVER_NAME`, and earlier ones from the shared alias list (`isT3McpServerName`).

After a sync, keep upstream's lines in `cases/`. In `run.ts`, write tool names without `t3_`; the test below lists the ones left.

Ours alone: `evals/mcp-tool-use/run.cases.test.ts`. It builds every case against the shipped Claude template and fails on a case that does not build, a check or mock for a tool its thread is not offered, text that names a tool this checkout does not have, an app tool offered twice or under another server name, and an upstream name left in the runner or graders.

## Upstream files changed

- `evals/mcp-tool-use/run.ts` — `McpToolUseCase` resolves tool names on decode, and `normalizeToolName` in captures; the server prefix follows the shared constant; seven tool names lose `t3_` again; a prior call to another MCP server's tool (`mcp__linear__get_issue`) replays on Claude as it does on Codex; `withEngine` is exported for the test.
- `evals/mcp-tool-use/README.md` — which names a case may use.

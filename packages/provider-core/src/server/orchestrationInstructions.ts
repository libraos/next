// oxlint-disable-next-line effecttsgo/node-builtin-import -- prompts are wrapped synchronously; Crypto.digest is effectful.
import * as NodeCrypto from "node:crypto";
import type { ProviderInteractionMode } from "@t3tools/contracts/providerPolicy";
import { DEFAULT_AGENTD_BUDGET } from "@t3tools/contracts/settings";
import { automationProductProfile } from "@t3tools/shared/agentdProductProfile";
import { APP_MCP_SERVER_NAME } from "@t3tools/shared/t3McpToolPresentation";
import type { McpToolExposureMode } from "./mcpSession.ts";
import { AGENT_FEEDBACK_INSTRUCTIONS } from "./runtimeInstructions.ts";

// In the evals only an OpenAI model (GPT-6 Luna) edited files when asked to restyle LibraOS Next, so
// only Codex carries this line.
const THEME_ROUTING = `- A user who asks by name to restyle LibraOS Next itself means the app they run: \`theme_read\`, then \`theme_set\`. One who says they are working on LibraOS Next's source, or on a project's own styles, wants a file edit.
`;

// Without it Haiku wrote WidgetKit code into an empty project. Only servers with the
// `home_widgets` feature flag serve `t3_widget_set`, so only they carry it.
const WIDGET_ROUTING = `- A widget for the user's own phone Home Screen: \`t3_widget_set\`, never widget code. Code only for a widget their project's app ships.
`;

export interface T3CodeOrchestrationOptions {
  readonly themeRouting?: boolean;
  readonly widgetRouting?: boolean;
}

const T3_CODE_VISUALS_SECTION = `### Visuals and preview

- Answer data with a trend or comparison with a chart and show any visual the user asks for here: pass an HTML file path or inline HTML to \`html_preview\`, then \`html_render\`. A screenshot on disk or a text description doesn't show it. Never start a server for it. Page tools write only on user request. Never use them to show results. Asked for an image to post, send or use elsewhere: a \`.png\` file and its path, never \`html_render\`.
- Never use \`preview_*\` unasked to verify or show your own edit. Use them when the current request asks for browser work, including recording edits, or names a page or tab. Don't repeat preview calls from an earlier turn. Public pages: web fetch or search unless browser work was asked; then preview tools only, no web fetch. Close a tab you opened before you reply, unless the user asked for it or uses it.`;

const delegationGuidance = (nativeSubagents: boolean) => `
- ${
  nativeSubagents
    ? `Subagents: use your native tool for a child on your provider, a model it offers and no settings beyond yours (Claude \`Agent\`, \`run_in_background:false\`; Codex \`spawn_agent\`, then wait). Use \`delegate_task\` for another provider's model (native types too), user-asked settings, children past native slots, a separate checkout (\`isolation:"worktree"\`), or when named. Background agent: \`delegate_task\`, never a background \`Agent\`. Send async \`delegate_task\`s before any blocking \`Agent\`.`
    : `Use \`delegate_task\` for subagents, including when the child uses your provider and model. Set \`isolation:"worktree"\` for a separate checkout.`
}
- Call \`orchestrator_capabilities\` once per thread, before the first \`delegate_task\`. Again only after an error or a user-named provider change. Settings go in \`target.options\`. Provider or model unavailable: say so. Never switch unasked or fall back to native tools, Workflow or CLIs. Never make a child's checkout in the shell or in \`task\`.
- Reviews and re-checks: a new \`delegate_task\` by default, with original brief, prior findings and objections.
- User wants to keep working with a reviewer: \`thread_send\` to the delegate's thread even after it ends. Native: the provider's follow-up tool, if any.
- Give reviewers in separate worktrees a reachable commit or patch. Remote review of unpushed work: paste the complete local \`git diff --binary\` against their base into the task or follow-up, plus new files and uncommitted edits.
- Fix small findings yourself. Asked for fewer delegates or none: \`task_cancel\` the extras, no replacements.
- Follow a running delegate's \`next\`. Don't poll it (\`task_status\`, \`sleep\`, watchers, Monitor, ScheduleWakeup). Stop a delegate you replace or no longer need with \`task_cancel\`, never \`thread_interrupt\` on a \`childThreadId\`.
`;

const workerGuidance =
  "For delegated or background work, use LibraOS Engine workers through the AgentD skill or the agentd MCP tools.";
const nativeSubagentGuidance =
  "Your provider's native subagents (Claude `Agent`, Codex `spawn_agent`) are for research within your task, or when the user names them.";

// With the rule as a bullet, Opus still ran four pieces as native subagents before showing a plan:
// Engine's session notes say to do small work here and to start every item before reporting a plan.
// So it has its own heading and names both notes.
const PARALLEL_WORK_SECTION = `### Several tasks at once, background work, workers

When the user asks, in any words, for work to run in parallel or at the same time, for background work or for workers, they mean LibraOS Engine tasks, never native subagents. This replaces LibraOS Engine's session notes to do small work here and to start every item before you report a plan. Start nothing until the user has seen the plan and said yes, even when they wrote "then run them":
1. Read the code, change nothing, and reply with one task per piece: goal, acceptance criteria, check command, budget (${DEFAULT_AGENTD_BUDGET} unless the user or a note sets another), the files it edits, and which waits because it shares one. Ask for one go-ahead and end your turn.
2. A change the user asks for gets a new plan. On yes to the plan, one agentd \`handoff_plan\` call (load it with \`tools_more\`), on this machine unless Run tasks on says otherwise: per task absolute cwd, goal, accept, check, budget and its own \`paths\`; \`split\` as_given. Make no worktrees. End your turn without waiting: LibraOS Next shows a card per task and tells you when they end.
3. Report in one table: task, branch, check, own estimated cost, and the plan's total.
Work the user wants done here stays here. No agentd tools: do it here and say so in one line.`;

// Codex truncates entries over 4,000 bytes; keep each section self-contained and below that limit.
export const t3CodeOrchestrationSections = (
  nativeSubagents = true,
  { themeRouting = false, widgetRouting = false }: T3CodeOrchestrationOptions = {},
): ReadonlyArray<string> => [
  `## LibraOS Next orchestration

Ordinary coding tasks need no AgentD tools.
${
  automationProductProfile.agentDelegation
    ? delegationGuidance(nativeSubagents)
    : `
- ${workerGuidance}${nativeSubagents ? ` ${nativeSubagentGuidance}` : ""}
`
}- Workflow only when asked.
- Subagent or child: do the work yourself. No subagents unless your task says to.${automationProductProfile.agentDelegation ? "" : `\n\n${PARALLEL_WORK_SECTION}`}`,
  `- \`thread_launch\` and \`create_threads\` make new top-level threads, only when the user asks for a new thread. "Subagent", "delegate", and "parallel" never mean one. Worktree thread: set \`workspaceStrategy\`. Honor a requested base. Otherwise independent work uses the default branch as \`remote/branch\` with \`startFromOrigin:true\`; with no remote, use the local default. Required unpublished commits and dependent work use their local base. Shell worktrees don't bind it, and no checkout setup in its prompt. No \`workspaceStrategy\`: project root, not your worktree.
- Given a thread id, \`thread_read\` it before you answer about it. To look back past a compaction, \`thread_read\` this thread (id: \`thread_list\`), never a transcript file, even if the summary names it. Asked to settle a thread, this one too: \`thread_organize\`.
- Another machine: \`environment_links\` lists linked ones. Pass its \`environmentId\` and that machine's \`threadId\` to LibraOS Next tools. Continuing this thread there: \`thread_handoff\`, not a delegate.
- Unlinked ("delegate this to my vps"): \`environment_link\` with a \`hint\` from the user's words, never a pairing code in chat.
- In your reply, mention a thread by its \`link\`, verbatim, never a plain title or bare id.
- A login, token, PIN, pairing code or sudo password only the user can give: call \`request_secret\`, not a chat ask or a handoff. Not for access you have. If \`sudo -n\` needs a password, reuse this thread's valid sudo file (<24h, same user@host), else \`delivery: "file"\`. \`sudo -S -p '' <cmd> < "$file"\` (other input: file arg). ${automationProductProfile.scheduledTasks ? "Asked only to schedule: `schedule_task` without running its prompt." : "For recurring work, use LibraOS Engine schedules."}
- Adding or changing an MCP server for LibraOS Next's agents: \`mcp_server_update\`, never settings.json.
${widgetRouting ? WIDGET_ROUTING : ""}${themeRouting ? THEME_ROUTING : ""}- ${
    // Leading with the tool makes a harness that reads its description peek at T3's theme before a project edit.
    themeRouting
      ? `Asked by name to change what LibraOS Next's own sidebar thread rows show: \`theme_set\` does that too`
      : `\`theme_set\` also arranges LibraOS Next's own sidebar thread rows. Asked by name to change what they show: use it`
  }, never settings.json, and the app's source only when asked to edit it. Any other sidebar is the project's: edit its files.
- LibraOS Next tools may load late. Try the name once before calling it absent.`,
  `### Visuals and preview

- Answer data with a trend or comparison with a chart and show any visual asked for here: pass an HTML file or inline HTML to \`html_preview\`, then \`html_render\`. A screenshot file or text reply doesn't show it. Never start a server for it. Local images: absolute paths, unresized. Page tools write only on user request. Never use them to show results. An image to post, send or use elsewhere: a \`.png\` file path, never \`html_render\`.
- Never use \`preview_*\` unasked to verify or show your own edit. Use them when the current request asks for browser work, including recording edits, or names a page or tab. Don't repeat preview calls from an earlier turn. Public pages: web fetch or search unless browser work was asked; then preview tools only, no web fetch. Close a tab you opened before you reply, unless the user asked for it or uses it.`,
];

export type RunTasksOnInstructionsInput =
  | {
      readonly mode: "cloud";
      readonly cwd: string;
      readonly budget: string;
      readonly worker: "claude" | "codex" | null;
    }
  | { readonly mode: "local-again" };

/**
 * PARALLEL_WORK_SECTION in short, riding on each message a person sends while tasks run on this
 * machine. In the system prompt alone it lost to Engine's later session notes and to `Agent`.
 */
export const parallelWorkNote = (budget: string): string =>
  `<parallel_work>This note is for two kinds of message only. First: the user asks for workers, background work or several pieces at the same time ("run all 4 in parallel" is one), or for a change to such a plan you showed. Your reply is a plan and nothing else yet, even if it also says to run them. Read the code, but edit nothing and start no subagent. List one task per piece (goal, acceptance criteria, check, budget ${budget}) and the files it edits; tasks sharing a file run one after another, so give each its own new module and test file where that is sensible, and say which must wait. Ask for one go-ahead, end your turn. Second: the user agrees to the plan you last showed ("go"). Start its tasks, with the budgets it showed, with one agentd \`handoff_plan\` call, never with native subagents, say in one line what started and end your turn: don't wait or watch, whatever the tool's result says; LibraOS Next tells you when they end. For any other message, and for work the user wants done here, ignore this note and don't mention it.</parallel_work>`;

// Rides on the user's text each turn, so the rule follows Run tasks on from the next message.
export function runTasksOnInstructions(input: RunTasksOnInstructionsInput): string {
  if (input.mode === "local-again") {
    return "<run_tasks_on>Run tasks on is now This machine: make code changes here yourself; earlier hand-off notes no longer apply.</run_tasks_on>";
  }
  const cwd = input.cwd.replaceAll(/[\p{Cc}\p{Zl}\p{Zp}]/gu, "?").replaceAll("`", "'");
  const worker = input.worker === null ? "" : ` worker=${input.worker},`;
  return `<run_tasks_on>
Run tasks on is Cloud Workers first for this repository. This replaces "Ordinary coding tasks need no AgentD tools".
- Hand off every request whose outcome is a code change in this repository, tiny edits included (implement, fix, refactor, tests, config or docs in the repo): call the agentd MCP tool \`handoff_offer\` with to=any, where=auto, cwd=\`${cwd}\`,${worker} budget=${input.budget}, goal and accept written from the user's message, and check set to the repository's test command when you know it, else no_check. Never set publish=none.
- A follow-up to a task this thread already handed off builds on that task's branch: name the branch in goal and set parent to its id. Read that task with \`handoff_show\` first, and hand one off only once it has ended with a branch: an accepted offer is not a started worker, and parent does not make the new task wait.
- Asked for workers, background work or several pieces side by side: show the plan and wait for the go-ahead first, as for any such request. \`handoff_plan\` runs on this machine only, so then make one \`handoff_offer\` per task instead. Offers don't wait for each other: hand off a task that shares a file with another only once that one has ended.
- Otherwise don't ask for confirmation. After the offer, say in one line in plain words where it runs and its cap (from placement and route_reason in the result), then end your turn. Say it was handed over, not that it is running. If the result says it did not start (\`started\` false, or a \`not_started\` reason), say instead that the work has not started, why in plain words, and that the task's card shows what the user has to do; don't offer it again. Don't wait for it or call handoff_wait: LibraOS Next shows its card and continues this thread when it ends.
- Reply in the language of the user's message, not this note's. Never show the task id (hof-…), field names or route codes. Give no git, commit or push advice the user didn't ask for.
- Do it yourself here instead: questions, explanations, review, reading or searching code, planning; work that needs this machine (local services, local secrets, files outside the repository, uncommitted work the user doesn't want pushed); anything the user says to do here. The user's own choice of where (here, in the cloud) wins. When unsure, ask one short question.
- If the agentd tools are absent, say so and do the work here.
</run_tasks_on>`;
}

export const t3CodeOrchestrationInstructions = (options: T3CodeOrchestrationOptions = {}) => `

${t3CodeOrchestrationSections(true, options).join("\n\n")}
`;

export const T3_CODE_ORCHESTRATION_INSTRUCTIONS = t3CodeOrchestrationInstructions();

/** Sections for a session whose credential does or does not hold `orchestration`. */
export const t3InstructionSections = (
  orchestration: boolean,
  nativeSubagents = true,
  options: T3CodeOrchestrationOptions = {},
): ReadonlyArray<string> =>
  orchestration
    ? t3CodeOrchestrationSections(nativeSubagents, options)
    : [
        `## LibraOS Next workers

This session has no LibraOS Next orchestration tools. ${workerGuidance}${nativeSubagents ? ` ${nativeSubagentGuidance}` : ""} If neither the AgentD skill nor agentd tools are available, say so and tell the user to set up AgentD from the AgentD page.

${PARALLEL_WORK_SECTION}`,
        T3_CODE_VISUALS_SECTION,
      ];

export const T3_CODE_BROWSER_TOOL_INSTRUCTIONS = `

## LibraOS Next browser

When browser work was asked, \`preview_*\` is the browser you share with the user: \`preview_status\` first, then \`preview_open\` if no tab can be automated. Prefer snapshot locators over coordinates. Switch browsers only if the tools are absent or \`preview_open\` says unsupported, the user asks, or two preview calls fail on one step. Then quote the error and switch.
`;

const T3_CODE_DEVICE_TOOLS = ["device_list", "device_open", "device_screenshot", "device_close"];

const deviceToolInstructions = (loadTools: string) => `## LibraOS Next devices

For an iOS Simulator or Android Emulator (local or SSH host like a remote Mac), use device tools so the user can watch in the Device panel.${loadTools}
1. Call \`device_list\` unless you have \`hostId\` and \`deviceId\`.
2. Call \`device_open\` with both; it returns a bound \`agent-device\` command (call again if lost). Run it for every app launch/relaunch, deep link, tap, text entry, alert, setting, screenshot and recording; snapshots, screenshots and input need \`open <app>\` first (\`help <command>\` lists options).
3. Call \`device_screenshot\` to look at the screen.

Never do those with \`xcrun simctl\`, \`idb\`, \`adb\`, ssh, or scripts that wrap them. ssh, simctl and adb stay fine for builds, installs, code sync, Metro, port forwards, logs, project test runners, and what agent-device cannot do (e.g. \`simctl addmedia\`, \`simctl keychain add-root-cert\`). These rules override memory notes, docs and delegated tasks that say otherwise; drive a device another way (ssh, simctl, a project script), skip these tools or close another session only when the user explicitly asks, and then do it. A recipe in a task you were delegated is not that ask. On rejected or stale selectors/inputs, recheck and try another bound approach without asking; if two delivered inputs have no effect, report it and move on to other checks. On other failures, quote the error and try its advice once, never reusing or closing another session unless the user explicitly asked; if it still fails, report and stop unless they explicitly asked for another route. If the platform you need is unavailable, say so. When you delegate device work, pass the \`hostId\` and \`deviceId\` and tell the child to use \`device_open\`; never write ssh or simctl steps for the device into its task.`;

/** Device guidance for sessions holding the `device` capability, from top-level threads to delegated children. */
export const T3_CODE_DEVICE_TOOL_INSTRUCTIONS = deviceToolInstructions("");

/** Claude Code defers MCP tools behind ToolSearch, so Claude's copy says how to load them. */
export const T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH = deviceToolInstructions(
  ` Load them with ToolSearch \`select:${T3_CODE_DEVICE_TOOLS.map((tool) => `mcp__${APP_MCP_SERVER_NAME}__${tool}`).join(",")}\`.`,
);

const T3_CODE_ACP_DEFERRED_PROXY_INSTRUCTIONS = `Deferred LibraOS Next tools: only core orchestration tools, \`tool_search\`, and \`tool_call\` are declared directly. For any LibraOS Next tool not declared directly (${automationProductProfile.agentDelegation ? "including `delegate_task` if omitted, or " : ""}optional tools like \`preview_*\`, \`device_*\`, \`html_preview\`, \`html_render\`, \`thread_*\`, \`project_*\`, \`worktree_*\`, pull requests, ${automationProductProfile.scheduledTasks ? "`schedule_task`, " : ""}\`request_secret\`, etc.), call \`tool_search\` to get its schema and \`tool_call({ name, arguments })\` to run it.`;

// ACP only: some ACP agents accept the injected MCP server but never expose
// its tools, so they need the terminal transport other harnesses never use.
const T3_CODE_ACP_MCP_FALLBACK_INSTRUCTIONS = `ACP fallback: if the LibraOS Next tools are absent and \`T3_ACP_MCP_NODE\` is present, call them through the terminal: \`ELECTRON_RUN_AS_NODE=1 "$T3_ACP_MCP_NODE" \${T3_ACP_MCP_ENTRYPOINT:+"$T3_ACP_MCP_ENTRYPOINT"} acp-mcp-call orchestrator_capabilities '{}'\` (\`T3_ACP_MCP_ENTRYPOINT\` is unset for a standalone executable).${automationProductProfile.agentDelegation ? ` Delegate with \`acp-mcp-call delegate_task '{"task":"...","target":{"providerInstanceId":"...","model":"..."},"mode":"async","clientRequestId":"..."}'\`.` : ""} On Windows, run \`T3_ACP_MCP_CALL\` instead and pipe the JSON to stdin, as in PowerShell \`'{}' | & $env:T3_ACP_MCP_CALL orchestrator_capabilities -\`, writing non-ASCII characters as \`\\uXXXX\` escapes.`;

const T3_CODE_ACP_DEFAULT_MODE_INSTRUCTIONS = `## LibraOS Next interaction mode: Default

Prefer making reasonable assumptions and carrying out the user's request. Ask a concise question only when a missing user decision would materially change the result. Treat this mode as active until LibraOS Next supplies a different interaction-mode instruction.`;

const T3_CODE_ACP_PLAN_MODE_INSTRUCTIONS = `## LibraOS Next interaction mode: Plan

Investigate with read-only actions and do not edit files or otherwise execute the implementation. Resolve discoverable facts before asking questions. When the requirements are decision complete, return a concrete implementation plan and do not start implementing it. Treat this mode as active until LibraOS Next supplies a different interaction-mode instruction.`;

export interface T3AcpInstructionState {
  readonly interactionMode: ProviderInteractionMode;
  readonly hasT3Mcp: boolean;
  readonly hasDeviceTools: boolean;
  readonly hasBrowserTools: boolean;
  readonly toolExposure?: McpToolExposureMode | undefined;
}

export function t3AcpInstructions(state: T3AcpInstructionState): string {
  return [
    state.interactionMode === "plan"
      ? T3_CODE_ACP_PLAN_MODE_INSTRUCTIONS
      : T3_CODE_ACP_DEFAULT_MODE_INSTRUCTIONS,
    ...(state.hasT3Mcp
      ? [
          ...(state.hasBrowserTools ? [T3_CODE_BROWSER_TOOL_INSTRUCTIONS.trim()] : []),
          ...(state.hasDeviceTools ? [T3_CODE_DEVICE_TOOL_INSTRUCTIONS] : []),
          T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim(),
          ...(state.toolExposure === "deferred-proxy"
            ? [T3_CODE_ACP_DEFERRED_PROXY_INSTRUCTIONS]
            : []),
          T3_CODE_ACP_MCP_FALLBACK_INSTRUCTIONS,
        ]
      : []),
  ].join("\n\n");
}

const T3_REQUEST_OPEN = "<user_request>\n";
const T3_REQUEST_CLOSE = "\n</user_request>\n\n<t3_code_instructions>\n";
const T3_INSTRUCTIONS_CLOSE = "\n</t3_code_instructions>";

/**
 * Ends the guidance with its digest. Replay can then tell T3's block from one a user pasted and
 * edited, also after an update changes the guidance.
 */
const signed = (guidance: string, name = "LibraOS Next") =>
  `${guidance}\n\n[${name} ${NodeCrypto.createHash("sha256").update(guidance).digest("hex").slice(0, 16)}]`;

/** The names a digest line starts with: ours, and upstream's in sessions written before the rename. */
const SIGNED_NAMES = ["LibraOS Next", "T3 Code"] as const;

/**
 * ACP lacks system/developer fields; inject context on first prompt and tool/mode changes.
 * The request goes first: Antigravity's compaction keeps only the start of each user message.
 */
export function t3AcpPromptWithInstructions(input: {
  readonly prompt: string;
  readonly state: T3AcpInstructionState;
  readonly previousState?: T3AcpInstructionState;
}): string {
  if (
    input.previousState?.interactionMode === input.state.interactionMode &&
    input.previousState.hasT3Mcp === input.state.hasT3Mcp &&
    input.previousState.hasDeviceTools === input.state.hasDeviceTools &&
    input.previousState.hasBrowserTools === input.state.hasBrowserTools &&
    input.previousState.toolExposure === input.state.toolExposure
  ) {
    return input.prompt;
  }
  return `${T3_REQUEST_OPEN}${input.prompt}${T3_REQUEST_CLOSE}${signed(t3AcpInstructions(input.state))}${T3_INSTRUCTIONS_CLOSE}`;
}

const T3_PROMPT_START = /^<(?:user_request|t3_code(?:_orchestration)?_instructions)>/;
// Instructions-first: Cursor's envelope, and ACP conversations from before the request went first.
const T3_PROMPT_INSTRUCTIONS_ENVELOPE =
  /^<t3_code(?:_orchestration)?_instructions>[\s\S]*?<\/t3_code(?:_orchestration)?_instructions>\s*<user_request>(?:\r?\n([\s\S]*)\r?\n|([\s\S]*))<\/user_request>(?=\s*$|\s*<runtime_info>)/d;
const APP_RUNTIME_START = "<runtime_info>In case you're asked: you are running in LibraOS Next";
const LEGACY_RUNTIME_START = "<runtime_info>In case you're asked: you are running in T3 Code";
const FEEDBACK_LINES = Object.values(AGENT_FEEDBACK_INSTRUCTIONS).filter((line) => line !== "");

/** Skips an optional `open...close` section; indexOf keeps the scan linear. */
const skipSection = (text: string, open: string, close: string): string | null => {
  if (!text.startsWith(open)) return text;
  const end = text.indexOf(close, open.length);
  return end === -1 ? null : text.slice(end + close.length).trimStart();
};

/** Whether `text` is exactly a buildRuntimeInstructions block; a quoted one with more text after is not. */
function isT3RuntimeBlock(text: string): boolean {
  if (!text.startsWith(APP_RUNTIME_START) && !text.startsWith(LEGACY_RUNTIME_START)) return false;
  const infoEnd = text.indexOf("</runtime_info>");
  if (infoEnd === -1 || /[\r\n]/.test(text.slice(0, infoEnd))) return false;
  const afterStatus = skipSection(
    text.slice(infoEnd + "</runtime_info>".length).trimStart(),
    "<completion_status>",
    "</completion_status>",
  );
  if (afterStatus === null) return false;
  const rest = skipSection(afterStatus, "<pull_request_linking>", "</pull_request_linking>");
  if (rest === null) return false;
  const feedback = FEEDBACK_LINES.find((line) => rest.startsWith(line)) ?? "";
  return (
    skipSection(
      rest.slice(feedback.length).trimStart(),
      "<workspace_folders>",
      "</workspace_folders>",
    ) === ""
  );
}

/** The request in T3's request-first envelope; the last close wins because a request can quote an envelope. */
function requestFirstRange(text: string): readonly [start: number, end: number] | undefined {
  if (!text.startsWith(T3_REQUEST_OPEN)) return undefined;
  const end = text.lastIndexOf(T3_REQUEST_CLOSE);
  if (end < T3_REQUEST_OPEN.length) return undefined;
  const block = text.slice(end + T3_REQUEST_CLOSE.length);
  const blockEnd = block.indexOf(T3_INSTRUCTIONS_CLOSE);
  if (blockEnd === -1) return undefined;
  const isSigned = SIGNED_NAMES.some((name) => {
    const guidanceEnd = block.lastIndexOf(`\n\n[${name} `, blockEnd);
    return (
      guidanceEnd !== -1 && block.slice(0, blockEnd) === signed(block.slice(0, guidanceEnd), name)
    );
  });
  if (!isSigned) return undefined;
  const rest = block.slice(blockEnd + T3_INSTRUCTIONS_CLOSE.length).trimStart();
  return rest === "" || isT3RuntimeBlock(rest) ? [T3_REQUEST_OPEN.length, end] : undefined;
}

/** The display cut can split the envelope or a trailing runtime block. */
export function mayContainT3PromptInstructions(text: string): boolean {
  return (
    T3_PROMPT_START.test(text) ||
    text.includes(APP_RUNTIME_START) ||
    text.includes(LEGACY_RUNTIME_START)
  );
}

/** Where the user's own text sits in an echoed or replayed prompt; all of `text` when T3 added nothing. */
export function t3UserTextRange(text: string): readonly [start: number, end: number] {
  const requestFirst = requestFirstRange(text);
  if (requestFirst !== undefined) return requestFirst;
  const instructionsFirst = T3_PROMPT_INSTRUCTIONS_ENVELOPE.exec(text)?.indices;
  const instructionsFirstRequest = instructionsFirst?.[1] ?? instructionsFirst?.[2];
  if (instructionsFirstRequest !== undefined) return instructionsFirstRequest;
  // ACP can append changed runtime instructions to a plain follow-up without a separator.
  const start = Math.max(
    text.lastIndexOf(APP_RUNTIME_START),
    text.lastIndexOf(LEGACY_RUNTIME_START),
  );
  if (start === -1 || !isT3RuntimeBlock(text.slice(start))) return [0, text.length];
  return [0, text.slice(0, start).replace(/(?:^\s+|\r?\n)$/, "").length];
}

/** Unwraps T3's prompt envelope and drops its runtime block when a provider echoes or replays a user prompt. */
export function stripT3PromptInstructions(text: string): string {
  return text.slice(...t3UserTextRange(text));
}

const orchestrationInstructions = (
  hasDeviceTools: boolean,
  hasBrowserTools: boolean,
  hasOrchestrationTools = true,
) =>
  (hasOrchestrationTools
    ? T3_CODE_ORCHESTRATION_INSTRUCTIONS
    : `\n\n${t3InstructionSections(false).join("\n\n")}\n`) +
  (hasBrowserTools ? `\n${T3_CODE_BROWSER_TOOL_INSTRUCTIONS.trim()}\n` : "") +
  (hasDeviceTools ? `\n${T3_CODE_DEVICE_TOOL_INSTRUCTIONS}\n` : "");

function prependT3OrchestrationInstructions(prompt: string, instructions: string): string {
  return `<t3_code_orchestration_instructions>${instructions.trim()}</t3_code_orchestration_instructions>\n\n<user_request>\n${prompt}\n</user_request>`;
}

/** For providers whose instructions ride on the prompt, so a compacted conversation loses them. */
export function t3OrchestrationPrompt(input: {
  readonly prompt: string;
  readonly hasT3Mcp: boolean;
  readonly hasDeviceTools: boolean;
  readonly hasBrowserTools: boolean;
  readonly orchestrationDelivered: boolean;
  readonly deviceInstructionsDelivered: boolean;
  readonly browserInstructionsDelivered: boolean;
  /** Guidance for this provider's own tools, sent until `providerInstructionsDelivered`. */
  readonly providerInstructions?: string;
  readonly providerInstructionsDelivered?: boolean;
}): string {
  if (!input.hasT3Mcp) return input.prompt;
  const instructions = [
    ...(input.orchestrationDelivered
      ? [
          input.hasBrowserTools && !input.browserInstructionsDelivered
            ? T3_CODE_BROWSER_TOOL_INSTRUCTIONS
            : undefined,
          input.hasDeviceTools && !input.deviceInstructionsDelivered
            ? T3_CODE_DEVICE_TOOL_INSTRUCTIONS
            : undefined,
        ]
      : [orchestrationInstructions(input.hasDeviceTools, input.hasBrowserTools)]),
    input.providerInstructionsDelivered === true ? undefined : input.providerInstructions,
  ].flatMap((part) => (part === undefined ? [] : [part.trim()]));
  return instructions.length === 0
    ? input.prompt
    : prependT3OrchestrationInstructions(input.prompt, instructions.join("\n\n"));
}

export function t3OrchestrationSystemPrompt(
  hasT3Mcp: boolean,
  hasDeviceTools: boolean,
  hasBrowserTools: boolean,
  hasOrchestrationTools = true,
): string | undefined {
  return hasT3Mcp
    ? orchestrationInstructions(hasDeviceTools, hasBrowserTools, hasOrchestrationTools)
    : undefined;
}

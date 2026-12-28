import {
  AgentdHandoffListJson,
  type AgentdHandoffListJsonRow,
  AgentdHandoffShowJson,
} from "@t3tools/contracts/agentd";
import * as Schema from "effect/Schema";

// Engine a886b7dfe's `handoff list` and `handoff show` JSON, from internal/agentd: HandoffList and
// HandoffShow (coordination.go), readinessParkTx (workerready.go), authParkTx (workerlogin.go),
// addStartRefusal (startrefusal.go), a2aState (a2astate.go). An older one (7ff3e72ce) parks alike
// with no not_started.
const decodeList = Schema.decodeUnknownSync(AgentdHandoffListJson);
const decodeShow = Schema.decodeUnknownSync(AgentdHandoffShowJson);

export const ENGINE_FOLDER = "/work/new-repo";
const SINCE = "2026-12-28T01:00:00+00:00";

interface Block {
  readonly kind: string;
  readonly tool: string;
  readonly why: string;
  readonly fix: string;
  readonly message: string;
}

const BLOCKS = {
  folder_not_trusted: {
    kind: "trust",
    tool: "claude",
    why: `Claude Code does not trust ${ENGINE_FOLDER}`,
    fix: `an owner confirms trust for ${ENGINE_FOLDER} in Settings > Worker readiness`,
    message:
      "Not started: Claude Code does not trust this project's folder. Trust it once; its waiting tasks then start by themselves.",
  },
  codex_sandbox_read_only: {
    kind: "codex_sandbox",
    tool: "codex",
    why: "the task declares work in its directory and its Codex worker's sandbox is read-only",
    fix: 'set codex_sandbox = "workspace-write" in [dispatch.rules] of config.toml',
    message:
      "Not started: Codex may only read files here and the task has to change some. Allow Codex to write in the project.",
  },
  codex_not_approved: {
    kind: "codex_approval",
    tool: "codex",
    why: "Codex does not approve agentd's MCP tools",
    fix: "an owner runs Connect codex in Settings > Agents",
    message: "Not started: Codex is not connected to LibraOS Engine. Connect Codex in Settings.",
  },
  provider_not_bound: {
    kind: "provider",
    tool: "claude",
    why: "its provider is gateway and no gateway is bound for claude workers",
    fix: "an owner binds one in Settings",
    message:
      "Not started: the model provider this task asks for is not set up. Set it up in Settings.",
  },
  not_signed_in: {
    kind: "sign_in",
    tool: "claude",
    why: "claude is not signed in",
    fix: "sign in to it once",
    message:
      "Not started: claude is not signed in on this machine. Sign in to it once; its waiting tasks then start by themselves.",
  },
  parent_not_started: {
    kind: "parent",
    tool: "claude",
    why: "the task it follows, hof-0000000009, has not finished",
    fix: "clear what hof-0000000009 waits for",
    message:
      "Not started: the task it follows has not finished. This one starts by itself once that one is done; if that one has not started, clear what it waits for.",
  },
  parent_closed: {
    kind: "parent",
    tool: "claude",
    why: "the task it follows, hof-0000000009, ended with no branch",
    fix: "cancel it or offer it again with --parent none",
    message:
      "Not started: the task it follows ended with no branch to go on from. Cancel this one, or offer it again as a task of its own.",
  },
} satisfies Record<string, Block>;

export type EngineReason = keyof typeof BLOCKS;
export const ENGINE_REASONS = Object.keys(BLOCKS) as ReadonlyArray<EngineReason>;
/** The reasons that older Engine parks for too. */
export const OLDER_ENGINE_REASONS = ENGINE_REASONS.filter((code) => !code.startsWith("parent_"));

/** The list row and the shown record of one task refused at start. */
export function engineRefusedStart(
  id: string,
  code: EngineReason,
  options: { readonly older?: boolean; readonly cwd?: string } = {},
): { readonly row: AgentdHandoffListJsonRow; readonly show: AgentdHandoffShowJson } {
  const block = BLOCKS[code];
  const cwd = options.cwd ?? ENGINE_FOLDER;
  const signIn = code === "not_signed_in";
  const park = signIn
    ? "auth required: "
    : code.startsWith("parent_")
      ? "waiting for its parent: "
      : `waiting for readiness: ${block.kind}: `;
  const shared = {
    id,
    state: "offered",
    worker_state: "blocked",
    a2a_state: "input-required",
    parked: `${park}${block.why}`,
    claimer: null,
    worker_cwd: cwd,
    origin: { tool: "claude", dir: cwd },
    updated: SINCE,
    ...(options.older === true
      ? {}
      : {
          not_started: {
            kind: block.kind,
            reason_code: code,
            tool: block.tool,
            why: block.why,
            fix: block.fix,
            message: block.message,
            folder: cwd,
            since: SINCE,
            from_user: "ada",
          },
        }),
  };
  const [row] = decodeList([{ ...shared, from: "claude-ab1234", goal: "Add a line" }]);
  const show = decodeShow({
    ...shared,
    title: "",
    body: { goal: "Add a line" },
    to_session: "any",
    worker: block.tool,
    worker_tool: null,
    start_tool: null,
    worker_wait: `${signIn ? "sign-in (auth_required)" : `readiness (${block.kind})`}: ${block.why}; ${block.fix}`,
    worker_note: signIn ? "auth_required:preflight" : `readiness:${block.kind}`,
    worker_blocked_at: SINCE,
    dispatched: null,
    dispatch_failed: 0,
    created: "2026-12-28T00:59:58+00:00",
    history: [
      { state: "offered", created: "2026-12-28T00:59:58+00:00", kind: null, note: "" },
      {
        state: "offered",
        created: SINCE,
        kind: signIn ? "auth_required" : "readiness",
        note: `waiting for readiness (${block.kind}): ${block.why}; fix: ${block.fix}`,
      },
    ],
  });
  return { row: row!, show };
}

/**
 * The same task once Engine's watchdog started it (handoffdeps.go sets dispatched and empties
 * worker_state; clearReadinessPark lifts the park). Show never has worker_running: only list does.
 */
export function engineStarted(
  show: AgentdHandoffShowJson,
  claimed: boolean,
): AgentdHandoffShowJson {
  const { not_started: _, parked: _parked, ...rest } = show;
  return decodeShow({
    ...rest,
    state: claimed ? "claimed" : "offered",
    claimer: claimed ? "claude-cd5678" : null,
    a2a_state: claimed ? "working" : "submitted",
    parked: null,
    worker_state: "",
    worker_wait: null,
    worker_note: "",
    worker_blocked_at: null,
    worker_tool: "claude",
    dispatched: "2026-12-28T01:00:30+00:00",
    dispatch_failed: 0,
  });
}

import * as Schema from "effect/Schema";

import { AgentdBackupFileName } from "./assets.ts";
import { ProjectId } from "./baseSchemas.ts";
import { CustomGatewayId } from "./customGateway.ts";

// agentd is the authority for tasks, approvals and workers; these are its `--json` answers as the
// server reads them and the shapes it serves. Fields agentd may leave out are optional or null.

export const AgentdHandoffId = Schema.String.check(Schema.isPattern(/^hof-[0-9a-f]{6,32}$/));
export type AgentdHandoffId = typeof AgentdHandoffId.Type;

export const AgentdWorkerTool = Schema.Literals([
  "claude",
  "codex",
  "opencode",
  "pi",
  "antigravity",
]);
export type AgentdWorkerTool = typeof AgentdWorkerTool.Type;

// Engine's worker-tools.md: capabilities describe enforcement, not whether a tool is installed.
export const AGENTD_WORKER_CAPABILITIES = {
  claude: { sandbox: false, commandRules: "hook", permissionBridge: true },
  codex: { sandbox: true, commandRules: "advisory", permissionBridge: false },
  opencode: { sandbox: false, commandRules: "deny", permissionBridge: false },
  pi: { sandbox: false, commandRules: "none", permissionBridge: false },
  // Engine's workertool_antigravity.go: worker-acp refuses what a block rule covers, agy has no sandbox.
  antigravity: { sandbox: false, commandRules: "deny", permissionBridge: false },
} as const satisfies Record<
  AgentdWorkerTool,
  { readonly sandbox: boolean; readonly commandRules: string; readonly permissionBridge: boolean }
>;

export const AgentdCloudGitHubRefusal = Schema.Literals([
  "not_connected",
  "token_revoked",
  "no_push",
  "not_found",
  "app_not_installed",
]);
export type AgentdCloudGitHubRefusal = typeof AgentdCloudGitHubRefusal.Type;

export class AgentdNotFoundError extends Schema.TaggedError<AgentdNotFoundError>()(
  "AgentdNotFoundError",
  /** bundled: the desktop app carries agentd, so it is never something to install separately. */
  { message: Schema.String, bundled: Schema.optionalKey(Schema.Boolean) },
) {}

/** A dispatch Engine refused because the worker tool has no usable provider binding. */
export const AgentdProviderRefusal = Schema.Struct({
  tool: AgentdWorkerTool,
  /** unbound: no gateway is bound; key: one is, but its key cannot be used. */
  problem: Schema.Literals(["unbound", "key"]),
});
export type AgentdProviderRefusal = typeof AgentdProviderRefusal.Type;

export class AgentdCommandError extends Schema.TaggedError<AgentdCommandError>()(
  "AgentdCommandError",
  {
    message: Schema.String,
    /** agentd answered that it is not set up yet (`agentd init` has not run). */
    notSetUp: Schema.Boolean,
    /** A cloud offer may have reached agentd; the next Start checks before offering again. */
    outcomeUnknown: Schema.optionalKey(Schema.Boolean),
    /** An earlier cloud submission agentd has no task for, which Start may replace with this draft. */
    replaceSubmission: Schema.optionalKey(Schema.String),
    /** A credential file of the user's that others can read; the app can make it private. */
    privateFile: Schema.optionalKey(Schema.String),
    cloudGitHubRefusal: Schema.optionalKey(AgentdCloudGitHubRefusal),
    /** The worker tool needs a provider binding, which an owner sets in Settings. */
    providerRefusal: Schema.optionalKey(AgentdProviderRefusal),
    /** The BYOK key field whose file holds the other provider's key; only to a host-file reader. */
    wrongKeyFile: Schema.optionalKey(Schema.Literals(["anthropic", "openai"])),
    /** The folder Claude Code hasn't been allowed to work in; Start asks before trusting it. */
    untrustedFolder: Schema.optionalKey(Schema.String),
    queuedStartRefusal: Schema.optionalKey(
      Schema.Literals(["no-longer-queued", "has-recipient", "no-checkout"]),
    ),
  },
) {}

export const AgentdError = Schema.Union([AgentdNotFoundError, AgentdCommandError]);
export type AgentdError = typeof AgentdError.Type;

const NullableString = Schema.optionalKey(Schema.NullOr(Schema.String));
const NullableNumber = Schema.optionalKey(Schema.NullOr(Schema.Number));
/** `local` or `cloud`; an Engine inside a workspace names the workspace instead. */
const PlacementJson = Schema.optionalKey(
  Schema.NullOr(
    Schema.Union([Schema.String, Schema.Struct({ kind: Schema.String, name: Schema.String })]),
  ),
);

/** A workspace name as Engine accepts it. */
export const AgentdWorkspaceName = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,39}$/),
);

export const AgentdCloudModelAccess = Schema.Literals(["libraos", "byok", "subscription"]);
export type AgentdCloudModelAccess = typeof AgentdCloudModelAccess.Type;
/** Whose plan a subscription job runs on: Claude Code on a Claude plan, Codex on a ChatGPT plan. */
export const AgentdCloudPlan = Schema.Literals(["claude", "codex"]);
export type AgentdCloudPlan = typeof AgentdCloudPlan.Type;

export const AgentdDoctorJson = Schema.Struct({
  ok: Schema.optionalKey(Schema.Boolean),
  set_up: Schema.optionalKey(Schema.Boolean),
  checks: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      status: Schema.String,
      detail: Schema.optionalKey(Schema.String),
      fix: Schema.optionalKey(Schema.String),
    }),
  ),
});
export type AgentdDoctorJson = typeof AgentdDoctorJson.Type;

/** Why an offered task's worker can't start, while Engine holds the task for that cause. */
const NotStartedJson = Schema.optionalKey(
  Schema.NullOr(
    Schema.Struct({ reason_code: NullableString, message: NullableString, since: NullableString }),
  ),
);

export const AgentdHandoffListJsonRow = Schema.Struct({
  id: Schema.String,
  title: NullableString,
  goal: NullableString,
  state: Schema.String,
  worker_state: NullableString,
  worker_running: Schema.optionalKey(Schema.Boolean),
  a2a_state: NullableString,
  worker_cwd: NullableString,
  claimer: NullableString,
  claimer_user: NullableString,
  cloud_state: NullableString,
  project: NullableString,
  issue: NullableString,
  updated: NullableString,
  version: Schema.optionalKey(Schema.Number),
  cloud_usd: NullableNumber,
  placement: PlacementJson,
  route_reason: NullableString,
  route_where: NullableString,
  /** The offering session, and the tool and directory it joined from (absent once it is gone). */
  from: NullableString,
  origin: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ tool: NullableString, dir: NullableString })),
  ),
});
export type AgentdHandoffListJsonRow = typeof AgentdHandoffListJsonRow.Type;

export const AgentdHandoffListJson = Schema.Array(AgentdHandoffListJsonRow);

/** One step of a worker's run as Engine summarised it; every part is optional so a new phase never breaks a read. */
const AgentdProgressEventJson = Schema.Struct({
  seq: NullableNumber,
  at: NullableString,
  phase: NullableString,
  text: NullableString,
});

/**
 * `handoff progress ID --after SEQ --json`: the events after SEQ and the SEQ to ask after next;
 * unsupported when the Job API keeps no progress.
 */
export const AgentdHandoffProgressJson = Schema.Struct({
  state: NullableString,
  events: Schema.optionalKey(Schema.NullOr(Schema.Array(AgentdProgressEventJson))),
  next: NullableNumber,
  unsupported: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
});
export type AgentdHandoffProgressJson = typeof AgentdHandoffProgressJson.Type;

/** One section of Engine's cost table: a line per attempt of every job in it, `job` its handoff. */
const CostLinesJson = Schema.optionalKey(
  Schema.NullOr(
    Schema.Struct({
      items: Schema.optionalKey(
        Schema.NullOr(Schema.Array(Schema.Struct({ job: NullableString, usd: NullableNumber }))),
      ),
    }),
  ),
);

export const AgentdHandoffShowJson = Schema.Struct({
  id: Schema.String,
  state: Schema.String,
  title: NullableString,
  body: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        goal: NullableString,
        labels: NullableString,
        model_access: NullableString,
        /** Set on a subscription job: the credential file each plan reads (a path, never its contents). */
        claude_token_file: NullableString,
        codex_auth_file: NullableString,
        state: Schema.optionalKey(NullableString),
        /** On a job uploaded from a checkout: the commit it went up as, the person's uncommitted changes then. */
        upload_head: NullableString,
      }),
    ),
  ),
  accept: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
  check_cmd: NullableString,
  verdict: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        verdict: Schema.String,
        check: NullableString,
        delivery: NullableString,
        next: NullableString,
      }),
    ),
  ),
  /** The plan (`handoff_plan`) the task is part of: its root handoff. */
  plan_root: NullableString,
  children: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
  /** Of the whole group of `jobs` handoffs, such as a plan's tasks, not of this one alone. */
  cost: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        jobs: NullableNumber,
        inference: CostLinesJson,
        worker: CostLinesJson,
        workspace: CostLinesJson,
        total: Schema.optionalKey(
          Schema.NullOr(
            Schema.Struct({
              usd: Schema.optionalKey(Schema.NullOr(Schema.Number)),
              estimate: Schema.optionalKey(Schema.Boolean),
            }),
          ),
        ),
      }),
    ),
  ),
  to_session: NullableString,
  to_user: NullableString,
  role: NullableString,
  claimer: NullableString,
  worker_running: Schema.optionalKey(Schema.Boolean),
  a2a_state: NullableString,
  required_labels: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
  queue_reason: NullableString,
  parked: NullableString,
  lease_started: NullableString,
  dispatched: NullableString,
  /** Engine's 0 or 1: its worker did not start (a refused dispatch). */
  dispatch_failed: Schema.optionalKey(Schema.NullOr(Schema.Union([Schema.Number, Schema.Boolean]))),
  /** When Engine tries a failed dispatch again by itself. */
  dispatch_retry_at: NullableString,
  not_started: NotStartedJson,
  history: Schema.optionalKey(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          state: Schema.String,
          created: NullableString,
          kind: NullableString,
          note: NullableString,
        }),
      ),
    ),
  ),
  worker_cwd: NullableString,
  origin: Schema.optionalKey(Schema.NullOr(Schema.Struct({ dir: NullableString }))),
  budget: NullableString,
  budget_state: NullableString,
  takeover: NullableString,
  worker_state: NullableString,
  worker_tool: NullableString,
  worker: NullableString,
  start_tool: NullableString,
  worker_branch: NullableString,
  lease_branch: NullableString,
  lease_device: NullableString,
  cloud_state: NullableString,
  placement: PlacementJson,
  route_reason: NullableString,
  route_where: NullableString,
  /** checkout: an uploaded job's branch comes back only into the checkout it went up from. */
  result_location: NullableString,
  worker_log: NullableString,
  worker_note: NullableString,
  worker_wait: NullableString,
  /** When its worker began to wait, or Engine parked its refused start. */
  worker_blocked_at: NullableString,
  report_note: NullableString,
  close_reason: NullableString,
  /**
   * Each ended worker's result; check_result is "passed", "failed: exit N", "not run" or "", and
   * diff_stat what its branch changed ("" for none).
   */
  results: Schema.optionalKey(
    Schema.NullOr(
      Schema.Array(Schema.Struct({ check_result: NullableString, diff_stat: NullableString })),
    ),
  ),
  project: NullableString,
  /** Pull requests linked to the task, as OWNER/REPO#N. */
  prs: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
  /** What the worker's branch changed against its base; Engine also lists each path, unread here. */
  worker_changes: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        files: NullableNumber,
        additions: NullableNumber,
        deletions: NullableNumber,
      }),
    ),
  ),
  created: NullableString,
  updated: NullableString,
  cloud: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        state: NullableString,
        worker_usd: NullableNumber,
        inference_usd: NullableNumber,
        total_usd: NullableNumber,
        /** The job's page in Console, where its cost is itemised; absent before Engine sent it. */
        cost_url: NullableString,
        note: NullableString,
        result: NullableString,
        reason: NullableString,
        /** A byok job on the person's own endpoint: its origin only, never the path or key (core#1966). */
        model_endpoint: NullableString,
        progress_latest: Schema.optionalKey(Schema.NullOr(AgentdProgressEventJson)),
      }),
    ),
  ),
});
export type AgentdHandoffShowJson = typeof AgentdHandoffShowJson.Type;

export const AgentdApprovalListJson = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    text: Schema.String,
    action: NullableString,
    handoff: NullableString,
    project: NullableString,
    ref: NullableString,
    session: NullableString,
    required_role: NullableString,
    created: NullableString,
  }),
);

export const AgentdInboxListJson = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    kind: Schema.String,
    from: NullableString,
    claimer: NullableString,
    title: NullableString,
    goal: NullableString,
    handoff: NullableString,
    at: NullableString,
    read: Schema.optionalKey(Schema.Boolean),
    resolved: Schema.optionalKey(Schema.Boolean),
  }),
);

export const AgentdUserListJson = Schema.Array(
  Schema.Struct({ name: Schema.String, role: Schema.String, created: NullableString }),
);

export const AgentdWhoJson = Schema.Struct({
  holders: Schema.optionalKey(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          user: NullableString,
          session: NullableString,
          tool: NullableString,
          node: NullableString,
          path: NullableString,
          resource: NullableString,
          since: NullableString,
          handoff: NullableString,
          issue: NullableString,
          activity: NullableString,
          state: NullableString,
          via: NullableString,
        }),
      ),
    ),
  ),
  resource: NullableString,
  server: NullableString,
  server_note: NullableString,
});

export const AgentdDoctorCheck = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  detail: Schema.NullOr(Schema.String),
  fix: Schema.NullOr(Schema.String),
});
export type AgentdDoctorCheck = typeof AgentdDoctorCheck.Type;

/** The desktop app's last pass installing its agentd and Skills for the terminal and agents. */
export const AgentdInstallRecord = Schema.Struct({
  action: Schema.Literals(["installed", "replaced", "unchanged", "kept-newer", "kept-unknown"]),
  /** The install.sh location; a kept agentd there is the person's own. */
  path: Schema.String,
  directory: Schema.String,
  onPath: Schema.Boolean,
  /** The line to add to a shell profile when the folder is not on PATH; the app never edits one. */
  pathLine: Schema.NullOr(Schema.String),
  skills: Schema.Array(Schema.String),
  /**
   * Windows: this root's services ran this app's agentd when the pass placed a new one, so that
   * agentd's install ran to write the service launcher it carries. Absent when it didn't run.
   */
  services: Schema.optionalKey(Schema.Struct({ agentd: Schema.String, ok: Schema.Boolean })),
});
export type AgentdInstallRecord = typeof AgentdInstallRecord.Type;

export const AgentdServiceName = Schema.Literals(["watchdog", "dash"]);
export type AgentdServiceName = typeof AgentdServiceName.Type;

/** agentd services that run a missing agentd or the old AgentD Desktop's: reported, never moved. */
export const AgentdServicesProblem = Schema.Struct({
  services: Schema.Array(Schema.Struct({ name: AgentdServiceName, program: Schema.String })),
  /** The agentd Repair registers; null when this app's is gone once it quits (an AppImage). */
  agentd: Schema.NullOr(Schema.String),
  /** The services Repair re-registers; empty when it isn't offered. */
  moves: Schema.Array(AgentdServiceName),
  /** Services on another working agentd that install would also move, so Repair isn't offered. */
  kept: Schema.optionalKey(Schema.Array(AgentdServiceName)),
  /** Services whose registration couldn't be read (macOS, Windows): install would rewrite them too. */
  unread: Schema.optionalKey(Schema.Array(AgentdServiceName)),
  /** Stale services whose program a systemd drop-in sets, which install doesn't rewrite. */
  overridden: Schema.optionalKey(Schema.Array(AgentdServiceName)),
  /** What agentd install asked the user to run first, before it would enable the services. */
  command: Schema.optionalKey(Schema.String),
  /** Linux: the watchdog runs this app's agentd, but systemd hasn't enabled or started its timer. */
  watchdogOff: Schema.optionalKey(Schema.Boolean),
  /**
   * Windows: the services run this app's agentd through ROOT\services\agentd-service.exe, but that
   * launcher isn't the one this agentd carries (an older release's). Repair runs `agentd`'s install.
   */
  launcher: Schema.optionalKey(Schema.Struct({ path: Schema.String, agentd: Schema.String })),
});
export type AgentdServicesProblem = typeof AgentdServicesProblem.Type;

/** What the user confirmed Repair re-registers: refused when a fresh check would move others. */
export const AgentdServicesRepairInput = Schema.Struct({ moves: Schema.Array(AgentdServiceName) });
export type AgentdServicesRepairInput = typeof AgentdServicesRepairInput.Type;

export const AgentdServicesRepairResult = Schema.Struct({
  ok: Schema.Boolean,
  /** What agentd install asked the user to run first, before it would enable the services. */
  command: Schema.optionalKey(Schema.String),
});
export type AgentdServicesRepairResult = typeof AgentdServicesRepairResult.Type;

export const AgentdStatus = Schema.Struct({
  /** `agentd version` as it printed it, such as "agentd v0.1.13 0d0b360a58c0". */
  version: Schema.String,
  ok: Schema.Boolean,
  setUp: Schema.Boolean,
  defaultWorker: Schema.optionalKey(Schema.NullOr(AgentdWorkerTool)),
  /**
   * Whether a local worker can take a dollar budget: agentd refuses one while its model prices are
   * empty. Null when agentd did not say.
   */
  dollarBudgets: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  /** `dispatch.max_workers`: how many local workers may run at once. Null when agentd did not say. */
  maxWorkers: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  /** CPUs on the machine local workers run on, for a suggested `maxWorkers`. */
  cpuCount: Schema.optionalKey(Schema.Number),
  /** Performance cores on that machine, where the platform tells them apart (macOS). */
  performanceCores: Schema.optionalKey(Schema.Number),
  /** That machine's memory in bytes, for a suggested `maxWorkers`. */
  memoryBytes: Schema.optionalKey(Schema.Number),
  teamServer: NullableString,
  checks: Schema.Array(AgentdDoctorCheck),
  /** The agentd binary the app runs. */
  binary: Schema.optionalKey(Schema.String),
  install: Schema.optionalKey(Schema.NullOr(AgentdInstallRecord)),
  /** agentd's services on a missing or old agentd, as last checked; null when none. */
  servicesProblem: Schema.optionalKey(Schema.NullOr(AgentdServicesProblem)),
  /** No config.toml yet, so `agentd init` still takes a permission mode. */
  firstSetup: Schema.optionalKey(Schema.Boolean),
  /** agentd's Skills the default worker cannot find; null when not looked at. A warning only. */
  missingSkills: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
});
export type AgentdStatus = typeof AgentdStatus.Type;

/** What Settings needs of the gateway this machine's workers use. */
export const AgentdWorkerGateway = Schema.Struct({
  /** False on an agentd without `config set dispatch.TOOL_base_url`. */
  supported: Schema.Boolean,
  /** `[dispatch] TOOL_model` per tool; "" when the tool picks its own. */
  models: Schema.Record(AgentdWorkerTool, Schema.String),
  /** The custom gateway this app last set for each tool; agentd does not show the URL it holds. */
  chosen: Schema.Record(AgentdWorkerTool, Schema.NullOr(Schema.String)),
});
export type AgentdWorkerGateway = typeof AgentdWorkerGateway.Type;

export const AgentdWorkerGatewayInput = Schema.Struct({
  tool: AgentdWorkerTool,
  /** One of this environment's custom gateways and a model of it; null goes back to the tool's own login. */
  gateway: Schema.NullOr(
    Schema.Struct({
      id: Schema.String,
      model: Schema.String.check(Schema.isMaxLength(256)),
    }),
  ),
});
export type AgentdWorkerGatewayInput = typeof AgentdWorkerGatewayInput.Type;

/** A request, filed by anyone, to bind a tool's workers to a gateway; only an owner approves it. */
export const AgentdWorkerProviderRequest = Schema.Struct({
  approval: Schema.String,
  /** As Engine holds it, sent back unchanged on Approve; shown as `origin`. */
  url: Schema.String,
  origin: Schema.String,
  /** A path, never a key; sent back unchanged on Approve, not shown. */
  keyFile: Schema.NullOr(Schema.String),
  requester: Schema.NullOr(Schema.String),
});
export type AgentdWorkerProviderRequest = typeof AgentdWorkerProviderRequest.Type;

/** Engine's `provider status` for one tool: the bound gateway's origin, never its key. */
export const AgentdWorkerProvider = Schema.Struct({
  tool: AgentdWorkerTool,
  origin: Schema.NullOr(Schema.String),
  hasKeyFile: Schema.Boolean,
  usable: Schema.Boolean,
  keyProblem: Schema.NullOr(Schema.String),
  requests: Schema.Array(AgentdWorkerProviderRequest),
});
export type AgentdWorkerProvider = typeof AgentdWorkerProvider.Type;

export const AgentdWorkerProviders = Schema.Struct({
  /** False on an Engine without `provider status`. */
  supported: Schema.Boolean,
  tools: Schema.Array(AgentdWorkerProvider),
});
export type AgentdWorkerProviders = typeof AgentdWorkerProviders.Type;

const ProviderUrl = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048));
/** Pasted into a password field and sent once to Engine; never stored, logged or shown. */
const ProviderKey = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096));

/** Engine's Settings actions for worker providers, each the signed-in owner's own click. */
export const AgentdWorkerProviderInput = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("bind"),
    tool: AgentdWorkerTool,
    url: ProviderUrl,
    key: Schema.optionalKey(ProviderKey),
  }),
  Schema.Struct({
    action: Schema.Literal("approve"),
    id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
    tool: AgentdWorkerTool,
    url: ProviderUrl,
    shownKeyFile: Schema.NullOr(Schema.String.check(Schema.isMaxLength(4096))),
    key: Schema.optionalKey(ProviderKey),
  }),
  Schema.Struct({
    action: Schema.Literal("cancel"),
    id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  }),
  Schema.Struct({ action: Schema.Literal("revoke"), tool: AgentdWorkerTool }),
]);
export type AgentdWorkerProviderInput = typeof AgentdWorkerProviderInput.Type;

export const AGENTD_MAX_WORKERS_LIMIT = 64;

/** `dispatch.max_workers`: how many local workers may run at once. */
export const AgentdSetMaxWorkersInput = Schema.Struct({
  maxWorkers: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: AGENTD_MAX_WORKERS_LIMIT })),
});
export type AgentdSetMaxWorkersInput = typeof AgentdSetMaxWorkersInput.Type;

/** Where a task's worker runs: this machine, a team node that leased it, or agentd's cloud. */
export const AgentdRunsOn = Schema.Literals(["local", "team", "cloud"]);
export type AgentdRunsOn = typeof AgentdRunsOn.Type;

/** Where Engine's routing placed a task: on Cloud Workers or on this machine. */
export const AgentdPlacement = Schema.Literals(["cloud", "local"]);
export type AgentdPlacement = typeof AgentdPlacement.Type;

/**
 * Engine's routing on a task: where it went, Engine's code for why it stayed here (none for the
 * cloud), and whether the routing chose (auto) or the offer said where. Absent on older Engines
 * and on tasks nothing routed.
 */
const AgentdRouteFields = {
  placement: Schema.optionalKey(AgentdPlacement),
  routeReason: Schema.optionalKey(Schema.String),
  routeWhere: Schema.optionalKey(Schema.String),
};

export const AgentdTaskRow = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  state: Schema.String,
  workerState: Schema.NullOr(Schema.String),
  workerRunning: Schema.Boolean,
  /** From the claiming session; `handoff list` names no worker tool. */
  workerTool: Schema.NullOr(Schema.String),
  workerName: NullableString,
  /** The checkout the task was offered in; the worker runs in a worktree of it. */
  workerCwd: NullableString,
  runsOn: AgentdRunsOn,
  project: Schema.NullOr(Schema.String),
  issue: Schema.NullOr(Schema.String),
  /** Null in the list: `handoff list --json` carries neither; `agentd.task` has both. */
  started: Schema.NullOr(Schema.String),
  branch: Schema.NullOr(Schema.String),
  updated: Schema.NullOr(Schema.String),
  cloudState: NullableString,
  a2aState: NullableString,
  cloudUsd: NullableNumber,
  ...AgentdRouteFields,
  /** The workspace it runs in, as that workspace's own Engine names it. */
  workspace: Schema.optionalKey(AgentdWorkspaceName),
});
export type AgentdTaskRow = typeof AgentdTaskRow.Type;

export const AgentdTaskVerdict = Schema.Struct({
  verdict: Schema.String,
  check: Schema.NullOr(Schema.String),
  delivery: Schema.NullOr(Schema.String),
  next: Schema.NullOr(Schema.String),
});
export type AgentdTaskVerdict = typeof AgentdTaskVerdict.Type;

/**
 * One step of a running worker, as Engine summarised its output: phase is setup, agent, check, fix,
 * push or done (a newer Engine may add others), text a short line such as "Run: go test ./...".
 */
export const AgentdProgressEvent = Schema.Struct({
  seq: Schema.Number,
  at: Schema.NullOr(Schema.String),
  phase: Schema.String,
  text: Schema.String,
});
export type AgentdProgressEvent = typeof AgentdProgressEvent.Type;

/** What a task's branch changed against its base. */
export const AgentdTaskChanges = Schema.Struct({
  files: Schema.Number,
  additions: Schema.Number,
  deletions: Schema.Number,
});
export type AgentdTaskChanges = typeof AgentdTaskChanges.Type;

/** The progress events Engine added since the last frame, and the task's state as it reported it. */
export const AgentdTaskProgress = Schema.Struct({
  state: Schema.NullOr(Schema.String),
  events: Schema.Array(AgentdProgressEvent),
});
export type AgentdTaskProgress = typeof AgentdTaskProgress.Type;

export const AgentdTask = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  goal: Schema.String,
  state: Schema.String,
  workerState: Schema.NullOr(Schema.String),
  /** Absent when Engine did not say; its `handoff show` so far names only the A2A state. */
  workerRunning: Schema.optionalKey(Schema.Boolean),
  a2aState: Schema.optionalKey(Schema.String),
  workerTool: Schema.NullOr(Schema.String),
  runsOn: AgentdRunsOn,
  accept: Schema.Array(Schema.String),
  check: Schema.NullOr(Schema.String),
  verdict: Schema.NullOr(AgentdTaskVerdict),
  /** This task's own cost, never its plan's. */
  costUsd: Schema.NullOr(Schema.Number),
  costEstimate: Schema.Boolean,
  /** The plan the task is part of, by its root handoff's id. */
  planId: Schema.optionalKey(Schema.String),
  /** On a plan's root only: the plan's tasks, and what they cost together. */
  planTasks: Schema.optionalKey(Schema.Array(Schema.String)),
  planCostUsd: Schema.optionalKey(Schema.Number),
  budget: Schema.NullOr(Schema.String),
  budgetState: Schema.NullOr(Schema.String),
  /** A session took the task over from its stopped worker, so a higher budget starts none. */
  takenOver: Schema.optionalKey(Schema.Boolean),
  branch: Schema.NullOr(Schema.String),
  note: Schema.NullOr(Schema.String),
  /** The worker's latest progress report, while it runs. */
  report: Schema.optionalKey(Schema.String),
  /** Engine's latest summarised step of the worker's run; absent on an Engine that keeps none. */
  progress: Schema.optionalKey(AgentdProgressEvent),
  /** What the task's branch changed, once Engine has counted it. */
  changes: Schema.optionalKey(AgentdTaskChanges),
  /** What a blocked worker waits for, as agentd recorded it (a permission prompt, a question). */
  waitingFor: Schema.optionalKey(Schema.String),
  /** The terminal command that opens a blocked worker's own session to answer it. */
  attachCommand: Schema.optionalKey(Schema.String),
  project: Schema.NullOr(Schema.String),
  hasLog: Schema.Boolean,
  started: Schema.NullOr(Schema.String),
  created: NullableString,
  queuedSince: NullableString,
  parked: Schema.optionalKey(Schema.String),
  parkAction: Schema.optionalKey(Schema.Literals(["unpark", "approval"])),
  queueBlock: Schema.optionalKey(Schema.String),
  /** While offered: why its local worker didn't start, from Engine's worker note or history. */
  startProblem: Schema.optionalKey(Schema.String),
  /** Engine's code for that reason, such as folder_not_trusted; an older Engine sends none. */
  startProblemCode: Schema.optionalKey(Schema.String),
  /** When Engine recorded it: a later refusal for the same reason has another time. */
  startProblemAt: Schema.optionalKey(Schema.String),
  /** Engine starts it again by itself, so nobody has to act on startProblem yet. */
  startRetries: Schema.optionalKey(Schema.Literal(true)),
  /** A worker claimed it or left changes on its branch: offered again, it started and stopped. */
  workedOn: Schema.optionalKey(Schema.Boolean),
  queuePickup: Schema.optionalKey(Schema.Literals(["recipient", "remote", "remote-eligible"])),
  startFolder: NullableString,
  updated: Schema.NullOr(Schema.String),
  ...AgentdRouteFields,
  /** Where a cloud task's branch comes back: origin (GitHub), or only this checkout for an uploaded job. */
  resultLocation: Schema.optionalKey(Schema.Literals(["checkout", "origin"])),
  /** An uploaded job's commit of the person's uncommitted changes; its own work starts after it. */
  uploadedCommit: Schema.optionalKey(Schema.String),
  cloud: Schema.optionalKey(
    Schema.Struct({
      state: Schema.String,
      modelAccess: Schema.NullOr(AgentdCloudModelAccess),
      /** The plan a subscription job bills; null for other model access. */
      plan: Schema.optionalKey(Schema.NullOr(AgentdCloudPlan)),
      /** The origin of the person's own endpoint a byok job sends its turns to; absent for official keys. */
      endpoint: Schema.optionalKey(Schema.String),
      workerUsd: Schema.NullOr(Schema.Number),
      inferenceUsd: Schema.NullOr(Schema.Number),
      totalUsd: Schema.NullOr(Schema.Number),
      /** The job's cost page in Console; absent when Engine names none. */
      costUrl: Schema.optionalKey(Schema.String),
      /** The job failed because the Job API's GitHub App can't reach the repository. */
      problem: Schema.optionalKey(Schema.Literals(["repository"])),
      githubRefusal: Schema.optionalKey(AgentdCloudGitHubRefusal),
      /** The task's own PR, else GitHub's compare page for its pushed branch; null without either. */
      pullRequest: Schema.optionalKey(
        Schema.NullOr(Schema.Struct({ url: Schema.String, number: Schema.NullOr(Schema.Number) })),
      ),
    }),
  ),
});
export type AgentdTask = typeof AgentdTask.Type;

export const AgentdApproval = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  requester: NullableString,
  action: Schema.NullOr(Schema.String),
  handoff: Schema.NullOr(Schema.String),
  project: Schema.NullOr(Schema.String),
  ref: Schema.NullOr(Schema.String),
  requiredRole: Schema.NullOr(Schema.String),
  created: Schema.NullOr(Schema.String),
});
export type AgentdApproval = typeof AgentdApproval.Type;

export const AgentdInboxItem = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  title: Schema.String,
  requester: NullableString,
  handoff: Schema.NullOr(Schema.String),
  at: Schema.NullOr(Schema.String),
  read: Schema.Boolean,
  resolved: Schema.Boolean,
});
export type AgentdInboxItem = typeof AgentdInboxItem.Type;

export const AgentdPerson = Schema.Struct({
  name: Schema.String,
  role: Schema.String,
  created: Schema.NullOr(Schema.String),
});
export type AgentdPerson = typeof AgentdPerson.Type;

export const AgentdHolder = Schema.Struct({
  user: Schema.NullOr(Schema.String),
  tool: Schema.NullOr(Schema.String),
  node: Schema.NullOr(Schema.String),
  path: Schema.NullOr(Schema.String),
  since: Schema.NullOr(Schema.String),
});
export type AgentdHolder = typeof AgentdHolder.Type;

export const AgentdNode = Schema.Struct({
  name: Schema.String,
  host: Schema.String,
  person: Schema.NullOr(Schema.String),
  state: Schema.String,
  why: Schema.NullOr(Schema.String),
  seen: Schema.String,
  offline: Schema.Boolean,
});
export type AgentdNode = typeof AgentdNode.Type;

export const AgentdPeople = Schema.Struct({
  people: Schema.Array(AgentdPerson),
  /** Who works at `target` now (`agentd who`); empty without a target. */
  holders: Schema.Array(AgentdHolder),
  nodes: Schema.optionalKey(Schema.Array(AgentdNode)),
});
export type AgentdPeople = typeof AgentdPeople.Type;

const TaskText = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4000));
// POSIX, a Windows drive (C:\ or C:/) or a UNC share (\\host\share).
const AbsolutePath = Schema.String.check(Schema.isPattern(/^(?:\/|[A-Za-z]:[\\/]|\\\\[^\\])/));
const IssueRef = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9][\w.-]{0,99}\/[\w.-]{1,100}#[1-9]\d{0,9}$/),
);

export const AgentdTaskInput = Schema.Struct({ id: AgentdHandoffId });
export type AgentdTaskInput = typeof AgentdTaskInput.Type;

export const AgentdStopTaskInput = Schema.Struct({ id: AgentdHandoffId, reason: TaskText });
export type AgentdStopTaskInput = typeof AgentdStopTaskInput.Type;

export const AgentdApprovalId = Schema.String.check(Schema.isPattern(/^apr-[0-9a-f]{6,32}$/));
// No force: agentd's own rules on who may answer (a team's self-approval, policies) stay its own.
export const AgentdAnswerApprovalInput = Schema.Struct({
  id: AgentdApprovalId,
  approve: Schema.Boolean,
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2000))),
});
export type AgentdAnswerApprovalInput = typeof AgentdAnswerApprovalInput.Type;

// These policies belong to Engine configuration. Explicitly refuse them instead of stripping
// unknown fields and launching a worker without the caller's requested protection or session.
const UnsupportedWorkerOptions = {
  sandbox: Schema.optionalKey(Schema.Never),
  network: Schema.optionalKey(Schema.Never),
  rules: Schema.optionalKey(Schema.Never),
  commandRules: Schema.optionalKey(Schema.Never),
  permissionMode: Schema.optionalKey(Schema.Never),
  resume: Schema.optionalKey(Schema.Never),
};

export const AgentdStartTaskInput = Schema.Struct({
  ...UnsupportedWorkerOptions,
  goal: TaskText,
  accept: Schema.Array(TaskText).check(Schema.isMaxLength(20)),
  /** Null runs the task with no check (`--no-check`). */
  check: Schema.NullOr(TaskText),
  worker: AgentdWorkerTool,
  budget: Schema.String.check(
    Schema.isPattern(/^(?:\d{1,4}m|\$\d{1,4}(?:\.\d{1,2})?|\d{1,4}m,\$\d{1,4}(?:\.\d{1,2})?)$/),
  ),
  cwd: AbsolutePath,
  issue: Schema.NullOr(IssueRef),
  /** The person agreed to let Claude Code work in the folder an untrustedFolder refusal named. */
  trustClaudeFolder: Schema.optionalKey(Schema.Boolean),
  /**
   * auto: Engine places the task, by the account's "Run tasks on" and what the account and task
   * allow; it may go to Cloud Workers. Absent runs it on this machine.
   */
  where: Schema.optionalKey(Schema.Literal("auto")),
  /** With auto: Engine pushes the branch's commits first so the cloud job starts from them. */
  push: Schema.optionalKey(Schema.Boolean),
  /** Run it in this workspace, in its checkout of `repository` (else the workspace's own repository). */
  workspace: Schema.optionalKey(AgentdWorkspaceName),
  repository: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/)),
  ),
  /**
   * With workspace or auto: Engine's `--idem`. The same key again returns the task the first
   * request made, so a Start pressed again after a lost connection never makes a second task.
   */
  idem: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9.:_-]{0,127}$/)),
  ),
  cloud: Schema.optionalKey(Schema.Never),
});
export type AgentdStartTaskInput = typeof AgentdStartTaskInput.Type;

/** The open task agentd named when it refused a dispatch into the same directory or issue. */
export const AgentdBlockingTask = Schema.Struct({
  id: AgentdHandoffId,
  state: Schema.String,
  goal: Schema.NullOr(Schema.String),
  /** Its worker still runs, so Release would stop live work: the app does not offer it. */
  running: Schema.Boolean,
});
export type AgentdBlockingTask = typeof AgentdBlockingTask.Type;

export const AgentdStartTaskResult = Schema.Struct({
  id: Schema.String,
  started: Schema.Boolean,
  /** Why dispatch failed; the task stays offered in agentd. */
  note: Schema.NullOr(Schema.String),
  blocking: Schema.optionalKey(AgentdBlockingTask),
  cloudGitHubRefusal: Schema.optionalKey(AgentdCloudGitHubRefusal),
  /** The worker tool needs a provider binding; once bound, Start again dispatches the same task. */
  providerRefusal: Schema.optionalKey(AgentdProviderRefusal),
  /** The task is an earlier cloud submission agentd found; nothing from this Start was sent. */
  earlier: Schema.optionalKey(Schema.Boolean),
  /** Where Engine placed an automatic task, and its code for why it stayed here. */
  placement: Schema.optionalKey(AgentdPlacement),
  routeReason: Schema.optionalKey(Schema.String),
  /** Started in this workspace. */
  workspace: Schema.optionalKey(AgentdWorkspaceName),
});
export type AgentdStartTaskResult = typeof AgentdStartTaskResult.Type;

/** A task offered from a thread (Hand to a worker there): the thread shows its card and hears its end. */
export const AgentdLinkThreadTaskInput = Schema.Struct({
  id: AgentdHandoffId,
  threadId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
});
export type AgentdLinkThreadTaskInput = typeof AgentdLinkThreadTaskInput.Type;

/**
 * Bring a finished task's branch into the thread's checkout; never over uncommitted work unasked.
 * An uploaded job's own changes are applied onto the working tree instead, leaving HEAD and the
 * person's uncommitted changes as they are.
 */
export const AgentdPullTaskBranchInput = Schema.Struct({
  id: AgentdHandoffId,
  cwd: AbsolutePath,
  /** The person said to go ahead although the checkout has uncommitted changes. */
  overUncommitted: Schema.Boolean,
  /** Check out the task's branch in this checkout instead; refused while it has uncommitted changes. */
  checkout: Schema.optionalKey(Schema.Boolean),
});
export type AgentdPullTaskBranchInput = typeof AgentdPullTaskBranchInput.Type;

export const AgentdPullTaskBranchResult = Schema.Struct({
  /**
   * merged: the branch is in; applied: an uploaded job's changes are in the working tree,
   * uncommitted; checked-out: the branch is checked out; current: nothing new; uncommitted: stopped
   * to ask first, or a checkout refused; conflict: nothing was changed; no-branch: the task has no
   * branch to bring in yet.
   */
  outcome: Schema.Literals([
    "merged",
    "applied",
    "checked-out",
    "current",
    "uncommitted",
    "conflict",
    "no-branch",
  ]),
  branch: Schema.NullOr(Schema.String),
  /**
   * Only when an uploaded job's changes did not apply: the files Git named, maybe none. The branch
   * is then in the checkout, for Check out the branch.
   */
  conflicts: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type AgentdPullTaskBranchResult = typeof AgentdPullTaskBranchResult.Type;

/** Dispatch an existing offered task, optionally resolving a conflict from an earlier start. */
export const AgentdRetryStartInput = Schema.Union([
  Schema.Struct({
    ...UnsupportedWorkerOptions,
    id: AgentdHandoffId,
    worker: AgentdWorkerTool,
    action: Schema.Literals(["release", "force"]),
    blocking: AgentdHandoffId,
    queued: Schema.optionalKey(Schema.Literal(true)),
  }),
  Schema.Struct({
    ...UnsupportedWorkerOptions,
    id: AgentdHandoffId,
    worker: AgentdWorkerTool,
    action: Schema.Literals(["queued", "parked"]),
    trustedFolder: Schema.optionalKey(AbsolutePath),
    /** Trust and start: ask unless Claude Code trusts the checkout itself, not only a parent. */
    confirmTrust: Schema.optionalKey(Schema.Literal(true)),
  }),
]);
export type AgentdRetryStartInput = typeof AgentdRetryStartInput.Type;

/** Asks which folder Claude Code still needs trust for, or records the trust the person gave. */
export const AgentdFolderTrustInput = Schema.Struct({
  /** The server takes the folder from its own project, never from the client. */
  projectId: ProjectId,
  /** The folder an earlier answer named, once the person agreed to it. */
  trustedFolder: Schema.optionalKey(AbsolutePath),
});
export type AgentdFolderTrustInput = typeof AgentdFolderTrustInput.Type;
export const AgentdFolderTrust = Schema.Struct({
  /** The folder to ask the person about; null when there is nothing to ask. */
  untrustedFolder: Schema.NullOr(Schema.String),
});
export type AgentdFolderTrust = typeof AgentdFolderTrust.Type;

export const AgentdPeopleInput = Schema.Struct({
  target: Schema.optionalKey(Schema.Union([AbsolutePath, IssueRef])),
  includeNodes: Schema.optionalKey(Schema.Boolean),
});
export type AgentdPeopleInput = typeof AgentdPeopleInput.Type;

export const AgentdConnectAgentInput = Schema.Struct({
  agent: AgentdWorkerTool,
  dryRun: Schema.Boolean,
});
export type AgentdConnectAgentInput = typeof AgentdConnectAgentInput.Type;

export const AgentdJoinTeamInput = Schema.Struct({
  server: Schema.String.check(Schema.isMaxLength(2048)),
  /** Goes to agentd's stdin only, never into an argument list or a log. */
  ticket: Schema.String.check(Schema.isMaxLength(256)),
});
export type AgentdJoinTeamInput = typeof AgentdJoinTeamInput.Type;

/** What agentd printed for a command with no JSON answer (connect, join). */
export const AgentdCommandOutput = Schema.Struct({ output: Schema.String });
export type AgentdCommandOutput = typeof AgentdCommandOutput.Type;

/**
 * A backup of agentd's ledger, encrypted to an age public key (age1...) that the asking device
 * made and keeps the private key of: no secret reaches this host, and the file is useless to anyone
 * without that device's key.
 */
export const AgentdBackupRecipient = Schema.String.check(
  Schema.isPattern(/^age1[02-9ac-hj-np-z]{58}$/),
);
export const AgentdBackupCreateInput = Schema.Struct({ recipient: AgentdBackupRecipient });
export type AgentdBackupCreateInput = typeof AgentdBackupCreateInput.Type;

/** The backup made, with a signed URL to download it from until expiresAt. */
export const AgentdBackupCreated = Schema.Struct({
  fileName: AgentdBackupFileName,
  bytes: Schema.Number,
  sha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  created: Schema.String,
  relativeUrl: Schema.String,
  expiresAt: Schema.Number,
});
export type AgentdBackupCreated = typeof AgentdBackupCreated.Type;

export const AgentdCloudKeyFile = AbsolutePath.check(Schema.isPattern(/^[^\0\r\n]{2,4096}$/));
export const AgentdCloudBudget = Schema.String.check(
  Schema.isPattern(/^(?:(?!0+m)[0-9]{1,4}m,)?\$(?!0+(?:\.0{1,2})?$)[0-9]{1,4}(?:\.[0-9]{1,2})?$/),
);
/** OWNER/REPO as GitHub names it. */
export const AgentdGitHubRepository = Schema.String.check(
  Schema.isPattern(/^[a-z\d][a-z\d-]{0,38}\/(?!-|\.{1,2}$)[\w.-]{1,100}$/i),
);
export const AgentdCloudTaskInput = Schema.Struct({
  goal: AgentdStartTaskInput.fields.goal,
  accept: AgentdStartTaskInput.fields.accept,
  check: AgentdStartTaskInput.fields.check,
  cwd: AbsolutePath,
  cloud: Schema.Struct({
    budget: AgentdCloudBudget,
    modelAccess: AgentdCloudModelAccess,
    anthropicKeyFile: Schema.optionalKey(AgentdCloudKeyFile),
    openaiKeyFile: Schema.optionalKey(AgentdCloudKeyFile),
    /** With byok instead of key files: the custom gateway whose URL, format and key the job uses. */
    gateway: Schema.optionalKey(CustomGatewayId),
    /** With subscription: the plan, and the file that overrides its configured one for this task. */
    plan: Schema.optionalKey(AgentdCloudPlan),
    claudeTokenFile: Schema.optionalKey(AgentdCloudKeyFile),
    codexAuthFile: Schema.optionalKey(AgentdCloudKeyFile),
    /** The repository chosen in the picker; absent runs on the checkout's origin. */
    project: Schema.optionalKey(AgentdGitHubRepository),
    /** The user saw that agentd has no task for this earlier submission and offers this draft in its place. */
    replaceSubmission: Schema.optionalKey(
      Schema.String.check(
        Schema.isPattern(/^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-8[a-f0-9]{3}-[a-f0-9]{12}$/),
      ),
    ),
  }),
});
export type AgentdCloudTaskInput = typeof AgentdCloudTaskInput.Type;

export const AgentdCloudSetupInput = Schema.Struct({
  /** Null reads the account alone, with no project (the AgentD page). */
  cwd: Schema.NullOr(AbsolutePath),
  includeBalance: Schema.Boolean,
});
export type AgentdCloudSetupInput = typeof AgentdCloudSetupInput.Type;

export const AgentdCloudGitHubCheckInput = Schema.Struct({ cwd: Schema.NullOr(AbsolutePath) });
export type AgentdCloudGitHubCheckInput = typeof AgentdCloudGitHubCheckInput.Type;

export const LIBRAOS_GITHUB_APP_INSTALL_URL = "https://github.com/apps/libraos/installations/new";

export const AgentdCloudGitHubCheck = Schema.Union([
  Schema.Struct({ state: Schema.Literal("unsupported") }),
  Schema.Struct({ state: Schema.Literal("connected"), login: Schema.String }),
  Schema.Struct({
    state: Schema.Literal("ready"),
    login: Schema.String,
    repository: Schema.String,
  }),
  Schema.Struct({
    state: AgentdCloudGitHubRefusal,
    repository: Schema.NullOr(Schema.String),
    login: Schema.NullOr(Schema.String),
    installUrl: Schema.NullOr(Schema.Literal(LIBRAOS_GITHUB_APP_INSTALL_URL)),
  }),
]);
export type AgentdCloudGitHubCheck = typeof AgentdCloudGitHubCheck.Type;

export const AgentdCloudReposInput = Schema.Struct({
  /** Empty lists every repository; else Engine filters them, for lists too long to send whole. */
  query: Schema.String.check(Schema.isPattern(/^[\w./-]{0,140}$/)),
});
export type AgentdCloudReposInput = typeof AgentdCloudReposInput.Type;

export const AgentdCloudRepository = Schema.Struct({
  fullName: AgentdGitHubRepository,
  private: Schema.Boolean,
});
export type AgentdCloudRepository = typeof AgentdCloudRepository.Type;

const HttpsUrl = Schema.String.check(Schema.isPattern(/^https:\/\/[^\s]{1,2000}$/));

export const AgentdCloudRepos = Schema.Union([
  /** Engine has no `cloud repos`, or its Cloud can't list them: the checkout's origin stays. */
  Schema.Struct({ state: Schema.Literal("unsupported") }),
  Schema.Struct({
    state: Schema.Literal("listed"),
    /** Why the list is empty; null when GitHub is connected and the App is installed somewhere. */
    reason: Schema.NullOr(Schema.Literals(["not_connected", "token_revoked", "app_not_installed"])),
    login: Schema.NullOr(Schema.String),
    repos: Schema.Array(AgentdCloudRepository),
    /** More repositories than Engine lists: search asks Engine instead of filtering these. */
    truncated: Schema.Boolean,
    installUrl: Schema.NullOr(HttpsUrl),
    settingsUrl: Schema.NullOr(HttpsUrl),
  }),
]);
export type AgentdCloudRepos = typeof AgentdCloudRepos.Type;

export const AgentdWorkspaceState = Schema.Literals([
  "creating",
  "starting",
  "running",
  "saving",
  "saved",
  "waking",
  "saved_at_limit",
  "unreachable",
]);
export type AgentdWorkspaceState = typeof AgentdWorkspaceState.Type;

/** One workspace as `workspace list --json` gives it; every figure is the gateway's, null when it names none. */
export const AgentdWorkspace = Schema.Struct({
  name: AgentdWorkspaceName,
  state: AgentdWorkspaceState,
  repo: Schema.NullOr(Schema.String),
  problem: Schema.NullOr(Schema.String),
  spentToday: Schema.NullOr(Schema.Number),
  spentMonth: Schema.NullOr(Schema.Number),
  limitPerDay: Schema.NullOr(Schema.Number),
  limitPerMonth: Schema.NullOr(Schema.Number),
  limitReached: Schema.NullOr(Schema.Literals(["day", "month"])),
  pricePerHour: Schema.NullOr(Schema.Number),
  currency: Schema.String,
  /** False: opened from another computer, which this one can see but not reach. */
  localKey: Schema.Boolean,
  /** Whether the person's own AI sessions may drive it; absent from an Engine without the switch. */
  agentAccess: Schema.optionalKey(Schema.Boolean),
  openedBy: Schema.optionalKey(Schema.Literals(["person", "agent"])),
  /** The machine this computer connected it as, while it keeps that connection's registration. */
  environmentId: Schema.optionalKey(Schema.String),
  /** A LibraOS Cloud workspace's Console id (`cws_…`), which Console names it by. */
  consoleId: Schema.optionalKey(Schema.String),
  /**
   * Opened on the person's own computing gateway, as Engine recorded it at the open; its origin
   * when Engine names it, as it does for one on another gateway than the one set now. Absent for a
   * LibraOS Cloud workspace, or when Engine can't say.
   */
  ownGateway: Schema.optionalKey(Schema.Struct({ origin: Schema.NullOr(Schema.String) })),
  /**
   * LibraOS Engine can't manage it with what it holds now (core#2181). `missing`: the gateway, or
   * LibraOS Cloud, was asked and has no such workspace for that key. `no_key`: Engine holds no key
   * for the place it is on. Absent when it can, and when it couldn't ask.
   */
  unmanaged: Schema.optionalKey(Schema.Literals(["missing", "no_key"])),
  /**
   * The LibraOS account that connected it as a machine. `signedIn`: it is the one signed in here
   * now, and only then `workspace` is that account's name, as `LibraosGatewayAccount` gives it.
   * Absent for a machine connected by a build that kept no account with it.
   */
  connectedWith: Schema.optionalKey(
    Schema.Struct({
      email: Schema.String,
      accountId: Schema.optionalKey(Schema.String),
      signedIn: Schema.Boolean,
      workspace: Schema.NullOr(Schema.String),
    }),
  ),
});
export type AgentdWorkspace = typeof AgentdWorkspace.Type;

/** Engine's fixed refusal codes; anything else reads as `failed`. */
export const AgentdWorkspaceErrorCode = Schema.Literals([
  "agent_terminal",
  "agent_access_off",
  "agent_not_allowed",
  "agent_open_off",
  "agent_limit_over",
  "agent_rate_limited",
  "not_workspace_person",
  "disclosure_mismatch",
  "remote_not_listening",
  "eula_not_accepted",
  "no_spending_limit",
  "limit_reached",
  "engine_older",
  "not_found",
  "unreachable",
  "busy",
  "gateway_refused",
  /** The gateway's own code: it doesn't offer workspaces. */
  "workspaces_unavailable",
  "not_running",
  "invalid_value",
  "set_failed",
  "clear_incomplete",
  "connection_lost",
  "repo_not_in_workspace",
  "not_ready",
  /** The workspace has no GitHub sign-in, and the repository can't be had without one. */
  "github_sign_in_needed",
  /** It is signed in to GitHub, on an account that can't read the repository. */
  "github_no_access",
  /** How a GitHub sign-in inside ended without one. */
  "github_code_expired",
  "github_declined",
  "github_cancelled",
  /** The LibraOS plan has no remote access, which a chat needs to move to a workspace. */
  "remote_not_in_plan",
  "no_credential",
  "budget_exceeded",
  "folder_not_trusted",
  /** LibraOS Engine isn't on this computer, or can't be started. */
  "engine_missing",
  /** The server archive a workspace downloaded isn't the one this app build pins. */
  "archive_mismatch",
  /** LibraOS refused another computer: the plan's computers are in use. */
  "too_many_computers",
  /** The workspace has as many relay devices as the plan allows. */
  "too_many_devices",
  /** This computer isn't signed in to LibraOS, or the browser approved another account. */
  "sign_in_needed",
  /** The workspace's sign-in ran out before LibraOS confirmed its removal: My computers can. */
  "revoke_stuck",
  /** LibraOS didn't revoke the Gateway key a workspace was given: Console's API keys page can. */
  "gateway_key_left",
  /** LibraOS Engine still holds the key of the account that was signed in before. */
  "account_changing",
  "failed",
]);
export type AgentdWorkspaceErrorCode = typeof AgentdWorkspaceErrorCode.Type;

export const AgentdWorkspaceError = Schema.Struct({
  code: AgentdWorkspaceErrorCode,
  message: Schema.String,
});
export type AgentdWorkspaceError = typeof AgentdWorkspaceError.Type;

export const AgentdWorkspaces = Schema.Union([
  /** Engine has no `workspace list --json`. */
  Schema.Struct({ state: Schema.Literal("unsupported") }),
  Schema.Struct({ state: Schema.Literal("listed"), workspaces: Schema.Array(AgentdWorkspace) }),
  Schema.Struct({ state: Schema.Literal("failed"), error: AgentdWorkspaceError }),
]);
export type AgentdWorkspaces = typeof AgentdWorkspaces.Type;

/** What this computer has to offer the item: the git identity to prefill, the GitHub account to copy. */
export const AgentdWorkspaceCredentialHere = Schema.Struct({
  gitName: Schema.String,
  gitEmail: Schema.String,
  githubAccount: Schema.NullOr(Schema.String),
});
export type AgentdWorkspaceCredentialHere = typeof AgentdWorkspaceCredentialHere.Type;

/**
 * What opening a workspace would use, from Engine's `workspace defaults --json`: one cached gateway
 * read that opens no connection. A null amount or price is not known, never zero.
 */
export const AgentdWorkspaceDefaults = Schema.Union([
  /** Engine has no `workspace defaults`: the form asks for a name only, as before. */
  Schema.Struct({ state: Schema.Literal("unsupported") }),
  Schema.Struct({
    state: Schema.Literal("read"),
    /**
     * Where an open goes, as Engine decides it: LibraOS Cloud, or the gateway `gateway` names. Kept
     * when it can't open there now. Absent from a server before it.
     */
    provider: Schema.optionalKey(Schema.Literals(["cloud", "gateway"])),
    credential: Schema.Literals(["key_file", "account", "none"]),
    /** The gateway the credential is for; null when Engine names none. */
    gateway: Schema.NullOr(Schema.String),
    agreementAccepted: Schema.Boolean,
    /** Room left under the budget that applies; null with `canOpen` means no cap is set. */
    availableUsd: Schema.NullOr(Schema.Number),
    pricePerHour: Schema.NullOr(Schema.Number),
    limitPerDay: Schema.NullOr(Schema.Number),
    limitPerMonth: Schema.NullOr(Schema.Number),
    currency: Schema.String,
    canOpen: Schema.Boolean,
    /** Engine's code for why it can't, shown through the same copy as a refusal. */
    reason: Schema.NullOr(AgentdWorkspaceErrorCode),
    /** This computer's git identity and GitHub account, which an open fills in from. */
    here: Schema.optionalKey(AgentdWorkspaceCredentialHere),
  }),
]);
export type AgentdWorkspaceDefaults = typeof AgentdWorkspaceDefaults.Type;

/**
 * Which gateway key LibraOS Engine holds, never the key: its gateway, and the id of the gateway's
 * last change in Engine's settings history (null when that shows none). The address alone doesn't
 * tell one key from another for the same gateway.
 */
export const AgentdHeldGatewayKey = Schema.Struct({
  origin: Schema.String.check(Schema.isMaxLength(2048)),
  change: Schema.NullOr(Schema.String.check(Schema.isMaxLength(500))),
});
export type AgentdHeldGatewayKey = typeof AgentdHeldGatewayKey.Type;

/** `workspace credential set`: the key is Engine's stdin and is kept nowhere here. Or `clear`. */
export const AgentdWorkspaceGatewayKeyInput = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("set"),
    url: Schema.String.check(Schema.isMaxLength(2048)),
    key: Schema.String.check(Schema.isMaxLength(4096)),
  }),
  /** A gateway saved in Providers: the server reads its address and key, so neither is typed twice. */
  Schema.Struct({ action: Schema.Literal("use"), gatewayId: CustomGatewayId }),
  Schema.Struct({ action: Schema.Literal("clear") }),
  /**
   * The gateway of the signed-in person's company, whose key this server gets from their sign-in
   * (core#2211). A key of their own that LibraOS Engine holds stays, and is answered as `held`:
   * `replace` is their yes to losing that one, and no other.
   */
  Schema.Struct({
    action: Schema.Literal("company"),
    replace: Schema.optionalKey(AgentdHeldGatewayKey),
  }),
]);
export type AgentdWorkspaceGatewayKeyInput = typeof AgentdWorkspaceGatewayKeyInput.Type;

export const AgentdWorkspaceGatewayKey = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("done") }),
  Schema.Struct({ kind: Schema.Literal("error"), error: AgentdWorkspaceError }),
  /** To `company` only: nothing was changed, as this key is the person's and `replace` isn't for it. */
  Schema.Struct({ kind: Schema.Literal("held"), key: AgentdHeldGatewayKey }),
]);
export type AgentdWorkspaceGatewayKey = typeof AgentdWorkspaceGatewayKey.Type;

/** One workspace's tasks, as its Engine last answered; unreachable ones keep the last read. */
export const AgentdWorkspaceTasks = Schema.Struct({
  name: AgentdWorkspaceName,
  reachable: Schema.Boolean,
  updatedAt: Schema.NullOr(Schema.String),
  tasks: Schema.Array(AgentdTaskRow),
});
export type AgentdWorkspaceTasks = typeof AgentdWorkspaceTasks.Type;

/** One task in a workspace, as `workspace task NAME ID --json` gives it. */
export const AgentdWorkspaceTaskInput = Schema.Struct({
  name: AgentdWorkspaceName,
  id: AgentdHandoffId,
});
export type AgentdWorkspaceTaskInput = typeof AgentdWorkspaceTaskInput.Type;

export const AgentdWorkspaceTask = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("task"),
    /** False: saved, unreachable or busy, so this is the workspace's last answer. */
    reachable: Schema.Boolean,
    updatedAt: Schema.NullOr(Schema.String),
    /** Null until a read inside found it. */
    task: Schema.NullOr(AgentdTask),
  }),
  Schema.Struct({ kind: Schema.Literal("error"), error: AgentdWorkspaceError }),
]);
export type AgentdWorkspaceTask = typeof AgentdWorkspaceTask.Type;

/** What the person may spend on one workspace before the gateway saves it. */
export const AgentdWorkspaceLimit = Schema.Struct({
  per: Schema.Literals(["day", "month"]),
  usd: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100_000 })),
});
export type AgentdWorkspaceLimit = typeof AgentdWorkspaceLimit.Type;

export const AgentdWorkspaceActionInput = Schema.Struct({
  name: AgentdWorkspaceName,
  /**
   * `stop` saves the workspace and keeps its disk; `checkout` clones `repo` inside if missing;
   * `renewKey` gives a running one on its own gateway a new key for its models, when the one inside
   * no longer works.
   */
  action: Schema.Literals(["open", "stop", "wake", "rm", "checkout", "renewKey"]),
  /** With `open`, from the form; without it Engine uses its own configured limit. */
  limit: Schema.optionalKey(AgentdWorkspaceLimit),
  /** With `open`: a limit per day and one per month together, as Run on → Cloud confirms them. */
  limits: Schema.optionalKey(Schema.Array(AgentdWorkspaceLimit)),
  /** With `open` and `checkout`: the GitHub repository checked out inside (OWNER/REPO). */
  repo: Schema.optionalKey(AgentdGitHubRepository),
  /**
   * With `open`: the person ticked bringing this computer's GitHub sign-in in. It is copied only
   * once the open succeeded, and only when Engine still lists GitHub to set.
   */
  copyGithub: Schema.optionalKey(Schema.Boolean),
});
export type AgentdWorkspaceActionInput = typeof AgentdWorkspaceActionInput.Type;

export const AgentdWorkspaceRemains = Schema.Literals([
  "saved_snapshots",
  "pushed_branches_and_pull_requests",
  "gateway_usage_records",
  "credential_copies_until_revoked",
]);

/** One entry of open's `to_set`: what is still to set inside, in Engine's own words. */
export const AgentdWorkspaceToSet = Schema.Struct({
  item: Schema.Literals(["git_identity", "github", "model_sign_in", "engine_connect"]),
  reason: Schema.String,
  /** Any one command is enough; else run each. */
  oneOf: Schema.Boolean,
  commands: Schema.Array(
    Schema.Struct({ where: Schema.Literals(["here", "inside"]), command: Schema.String }),
  ),
});
export type AgentdWorkspaceToSet = typeof AgentdWorkspaceToSet.Type;

/** What the server filled in after an open: null error is set; a failure never fails the open. */
export const AgentdWorkspaceFilled = Schema.Struct({
  item: Schema.Literals(["git-identity", "github-token"]),
  error: Schema.NullOr(AgentdWorkspaceError),
});
export type AgentdWorkspaceFilled = typeof AgentdWorkspaceFilled.Type;

/**
 * A LibraOS Gateway key a workspace was given that LibraOS didn't revoke and this computer no longer
 * can: the person revokes it on Console's API keys page. Keys of one workspace share `keyName`;
 * `hint`, the key's first characters, tells them apart there.
 */
export const AgentdWorkspaceGatewayKeyLeft = Schema.Struct({
  keyName: Schema.String,
  hint: Schema.optionalKey(Schema.String),
});
export type AgentdWorkspaceGatewayKeyLeft = typeof AgentdWorkspaceGatewayKeyLeft.Type;

export const AgentdWorkspaceActionResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("workspace"),
    workspace: AgentdWorkspace,
    /** Open's and wake's `to_set`, less what was filled in; absent from an Engine without it. */
    toSet: Schema.optionalKey(Schema.Array(AgentdWorkspaceToSet)),
    filled: Schema.optionalKey(Schema.Array(AgentdWorkspaceFilled)),
    /** The clone Engine's open skipped for want of GitHub, run once the sign-in was brought in. */
    checkout: Schema.optionalKey(Schema.Struct({ error: Schema.NullOr(AgentdWorkspaceError) })),
    /** The wake registered the workspace again (core#2268): connect pairs with its new relay host. */
    registeredAgain: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    kind: Schema.Literal("checked_out"),
    name: AgentdWorkspaceName,
    repo: AgentdGitHubRepository,
  }),
  /** `renewed`: a new key was put in now; false when the one inside works, or is the person's own. */
  Schema.Struct({ kind: Schema.Literal("key"), renewed: Schema.Boolean }),
  Schema.Struct({
    kind: Schema.Literal("removed"),
    name: AgentdWorkspaceName,
    /** False: the gateway did not confirm, so the workspace may still run and be billed. */
    gatewayConfirmed: Schema.Boolean,
    remains: Schema.Array(AgentdWorkspaceRemains),
    /** The workspace's Gateway keys that still work, whatever the gateway confirmed. */
    gatewayKeysLeft: Schema.optionalKey(Schema.Array(AgentdWorkspaceGatewayKeyLeft)),
  }),
  Schema.Struct({ kind: Schema.Literal("error"), error: AgentdWorkspaceError }),
]);
export type AgentdWorkspaceActionResult = typeof AgentdWorkspaceActionResult.Type;

/** The SHA-256 Engine prints for a text it asks a person to read, as it prints it. */
export const AgentdSha256 = Schema.String.check(Schema.isPattern(/^[0-9a-fA-F]{64}$/));

/** `workspace set NAME agent-access on|off`: whether the person's own AI sessions may drive it. */
export const AgentdWorkspaceAgentAccessInput = Schema.Struct({
  name: AgentdWorkspaceName,
  on: Schema.Boolean,
  /** Engine's digest of the disclosure the person was shown; on with it needs no terminal. */
  confirm: Schema.optionalKey(AgentdSha256),
});
export type AgentdWorkspaceAgentAccessInput = typeof AgentdWorkspaceAgentAccessInput.Type;

export const AgentdWorkspaceAgentAccess = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("set"), agentAccess: Schema.Boolean }),
  Schema.Struct({ kind: Schema.Literal("error"), error: AgentdWorkspaceError }),
]);
export type AgentdWorkspaceAgentAccess = typeof AgentdWorkspaceAgentAccess.Type;

export const AgentdWorkspaceAgentAccessDisclosureInput = Schema.Struct({
  name: AgentdWorkspaceName,
});
export type AgentdWorkspaceAgentAccessDisclosureInput =
  typeof AgentdWorkspaceAgentAccessDisclosureInput.Type;

/** `workspace set NAME agent-access --disclosure`: the text to show before turning it on. */
export const AgentdWorkspaceAgentAccessDisclosure = Schema.Union([
  /** Engine's own words, shown as written; `sha256` is what turning on confirms. */
  Schema.Struct({ kind: Schema.Literal("disclosure"), text: Schema.String, sha256: AgentdSha256 }),
  /** An Engine that turns it on only at a terminal. */
  Schema.Struct({ kind: Schema.Literal("unsupported") }),
  Schema.Struct({ kind: Schema.Literal("error"), error: AgentdWorkspaceError }),
]);
export type AgentdWorkspaceAgentAccessDisclosure = typeof AgentdWorkspaceAgentAccessDisclosure.Type;

/** Opens or closes a workspace's terminal (`workspace ssh`) or its dash (`workspace dash`). */
export const AgentdWorkspaceSessionInput = Schema.Struct({
  name: AgentdWorkspaceName,
  kind: Schema.Literals(["terminal", "dash"]),
  open: Schema.Boolean,
});
export type AgentdWorkspaceSessionInput = typeof AgentdWorkspaceSessionInput.Type;

export const AgentdWorkspaceSession = Schema.Union([
  /** The server's terminal session running `workspace ssh`; the page attaches to it. */
  Schema.Struct({
    kind: Schema.Literal("terminal"),
    threadId: Schema.String,
    terminalId: Schema.String,
    cwd: Schema.String,
  }),
  /**
   * The dash on the loopback address (`host:port`) of the computer running the server. Its one-time
   * sign-in link goes only to that computer's desktop app. Older servers send the link to every
   * client and no address.
   */
  Schema.Struct({
    kind: Schema.Literal("dash"),
    address: Schema.optionalKey(Schema.String),
    signInUrl: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literal("closed") }),
  Schema.Struct({ kind: Schema.Literal("error"), error: AgentdWorkspaceError }),
]);
export type AgentdWorkspaceSession = typeof AgentdWorkspaceSession.Type;

const AgentdWorkspacePortNumber = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: 65_535 }),
);

/**
 * `list` reads what listens inside (`workspace ports`, one connection, never a wake); `forward`
 * holds `workspace forward` open on the Engine computer's loopback until `stop`.
 */
export const AgentdWorkspacePortsInput = Schema.Union([
  Schema.Struct({ name: AgentdWorkspaceName, action: Schema.Literal("list") }),
  Schema.Struct({
    name: AgentdWorkspaceName,
    action: Schema.Literals(["forward", "stop"]),
    port: AgentdWorkspacePortNumber,
  }),
]);
export type AgentdWorkspacePortsInput = typeof AgentdWorkspacePortsInput.Type;

export const AgentdWorkspacePort = Schema.Struct({
  port: AgentdWorkspacePortNumber,
  /** The listening program's name, as the workspace reports it: data, shown as text. */
  process: Schema.NullOr(Schema.String),
  /** `127.0.0.1:PORT` on the Engine's computer while this server forwards it. */
  localAddress: Schema.NullOr(Schema.String),
});
export type AgentdWorkspacePort = typeof AgentdWorkspacePort.Type;

export const AgentdWorkspacePorts = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("ports"), ports: Schema.Array(AgentdWorkspacePort) }),
  Schema.Struct({
    kind: Schema.Literal("forward"),
    port: AgentdWorkspacePortNumber,
    localAddress: Schema.String,
  }),
  Schema.Struct({ kind: Schema.Literal("stopped"), port: AgentdWorkspacePortNumber }),
  Schema.Struct({ kind: Schema.Literal("error"), error: AgentdWorkspaceError }),
]);
export type AgentdWorkspacePorts = typeof AgentdWorkspacePorts.Type;

/**
 * A running workspace as a machine: `connect` pairs through the workspace's relay,
 * `disconnect` revokes its relay host and stops the server, and `status` reads its registration.
 */
export const AgentdWorkspaceRelayRoute = Schema.Struct({
  environmentId: Schema.String,
  relayHostId: Schema.String,
});
export type AgentdWorkspaceRelayRoute = typeof AgentdWorkspaceRelayRoute.Type;

export const AgentdWorkspaceMachineInput = Schema.Union([
  Schema.Struct({
    name: AgentdWorkspaceName,
    // `await` finishes a connect that answered `signIn`, once the code is approved. `gateway` gives
    // the server there its LibraOS Gateway key when it has none (core#2078). `link` links this
    // computer's server to it, for a chat that moves there; no answer names what with (core#2172).
    // `update` starts this app's version there, unless its server is newer or runs a chat (core#2177).
    action: Schema.Literals([
      "connect",
      "await",
      "disconnect",
      "status",
      "gateway",
      "link",
      "update",
    ]),
  }),
  /**
   * The relay routes of removed or disconnected workspaces whose removal LibraOS confirmed, kept
   * until the desktop app says it dropped them (`removed`), even across restarts.
   */
  Schema.Struct({
    action: Schema.Literal("routes"),
    removed: Schema.optionalKey(Schema.Array(AgentdWorkspaceRelayRoute)),
  }),
  /**
   * Removed workspaces whose remote access only My computers can end, kept across restarts until
   * the person or the account's list says the host is gone (`done`, by `key`), and the Gateway keys
   * workspaces were given that only Console's API keys page can revoke, until the person says so.
   */
  Schema.Struct({
    action: Schema.Literal("cleanup"),
    done: Schema.optionalKey(Schema.Array(Schema.String.check(Schema.isMaxLength(200)))),
  }),
]);
export type AgentdWorkspaceMachineInput = typeof AgentdWorkspaceMachineInput.Type;

export const AgentdWorkspaceMachine = Schema.Union([
  /** The workspace needs its own LibraOS sign-in, approved in a browser, to become a relay host. */
  Schema.Struct({
    kind: Schema.Literal("signIn"),
    name: AgentdWorkspaceName,
    userCode: Schema.String,
    verificationUriComplete: Schema.String,
    expiresAt: Schema.Number,
  }),
  /**
   * The workspace is its own relay host. `pairingUrl` holds a one-time pairing code and the relay
   * route, at the relay's own address: adding it as an environment reaches it through the relay.
   * `replacedHostIds`: the relay hosts it was before, which LibraOS dropped (core#2268).
   */
  Schema.Struct({
    kind: Schema.Literal("connected"),
    name: AgentdWorkspaceName,
    pairingUrl: Schema.String,
    environmentId: Schema.String,
    replacedHostIds: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
  /**
   * `environmentId` while this computer holds the workspace's relay registration, else null.
   * `disconnecting`: a Disconnect still trying (`retrying`), or one only My computers can finish.
   * `gatewayKeyLeft`, here and on a Disconnect's answers: the name of the Gateway key the workspace
   * was given that LibraOS didn't revoke, which the person revokes on Console's API keys page.
   */
  Schema.Struct({
    kind: Schema.Literal("status"),
    name: AgentdWorkspaceName,
    environmentId: Schema.NullOr(Schema.String),
    relayHostId: Schema.optionalKey(Schema.String),
    disconnecting: Schema.optionalKey(Schema.Literals(["retrying", "stuck"])),
    gatewayKeyLeft: Schema.optionalKey(Schema.String),
  }),
  /** Stopped inside; LibraOS hasn't confirmed the host's removal yet, and this computer retries. */
  Schema.Struct({
    kind: Schema.Literal("disconnecting"),
    name: AgentdWorkspaceName,
    environmentId: Schema.String,
    relayHostId: Schema.optionalKey(Schema.String),
    gatewayKeyLeft: Schema.optionalKey(Schema.String),
  }),
  /** The confirmed workspace relay route the client may remove. */
  Schema.Struct({
    kind: Schema.Literal("disconnected"),
    name: AgentdWorkspaceName,
    environmentId: Schema.NullOr(Schema.String),
    relayHostId: Schema.optionalKey(Schema.String),
    gatewayKeyLeft: Schema.optionalKey(Schema.String),
  }),
  /**
   * `gateway`: the server has a key (`present`), got one and restarted (`given`), LibraOS made none
   * (`refused`), its server is too old, or it is on its own gateway (`workspace`, no LibraOS key).
   * `workers`: Engine inside had a model for its workers (`ready`), runs them on the workspace's
   * LibraOS key (`set`), couldn't take it (`failed`), or couldn't say.
   */
  Schema.Struct({
    kind: Schema.Literal("gateway"),
    name: AgentdWorkspaceName,
    gateway: Schema.Literals(["present", "given", "refused", "old_server", "workspace"]),
    workers: Schema.optionalKey(Schema.Literals(["ready", "set", "failed", "unknown"])),
    restarted: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    kind: Schema.Literal("linked"),
    name: AgentdWorkspaceName,
    environmentId: Schema.String,
  }),
  /**
   * The server there runs this app's version now (`updated`), or did already, or a newer one
   * (`current`). An older one stays while a chat runs there (`busy`), or when its update failed.
   */
  Schema.Struct({
    kind: Schema.Literal("update"),
    name: AgentdWorkspaceName,
    server: Schema.Literals(["updated", "current", "busy", "kept"]),
  }),
  /** `pending`: a revocation is still waiting for LibraOS, so more routes may follow. */
  Schema.Struct({
    kind: Schema.Literal("routes"),
    routes: Schema.Array(AgentdWorkspaceRelayRoute),
    pending: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("cleanup"),
    workspaces: Schema.Array(
      Schema.Struct({
        key: Schema.String,
        name: Schema.String,
        environmentId: Schema.String,
        relayHostId: Schema.optionalKey(Schema.String),
        /** The Console and account whose list can confirm removal. */
        account: Schema.optionalKey(
          Schema.Struct({ id: Schema.String, consoleUrl: Schema.String }),
        ),
      }),
    ),
    gatewayKeys: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          ...AgentdWorkspaceGatewayKeyLeft.fields,
          key: Schema.String,
          /** The workspace it was given to. */
          name: Schema.String,
          /** The Console and account whose API keys page lists it. */
          account: Schema.optionalKey(
            Schema.Struct({ id: Schema.String, consoleUrl: Schema.String }),
          ),
        }),
      ),
    ),
  }),
  Schema.Struct({ kind: Schema.Literal("error"), error: AgentdWorkspaceError }),
]);
export type AgentdWorkspaceMachine = typeof AgentdWorkspaceMachine.Type;

export const AgentdWorkspaceCredentialItem = Schema.Literals([
  "git-identity",
  "github-token",
  "model-key",
]);
export type AgentdWorkspaceCredentialItem = typeof AgentdWorkspaceCredentialItem.Type;

/**
 * `workspace check`, `set` or `set --clear` for one item. `value` is set's stdin (git identity:
 * name, a line break, then email). GitHub also takes `copy`, this computer's `gh` sign-in read on
 * the server, and `signIn`, its device sign-in run inside: a one-time code, then `signInWait` says
 * how that `attempt` ended and `signInCancel` ends it. No token reaches a client.
 */
export const AgentdWorkspaceCredentialInput = Schema.Struct({
  name: AgentdWorkspaceName,
  item: AgentdWorkspaceCredentialItem,
  action: Schema.Literals([
    "check",
    "set",
    "clear",
    "copy",
    "signIn",
    "signInWait",
    "signInCancel",
  ]),
  value: Schema.optional(Schema.String.check(Schema.isMaxLength(4096))),
  attempt: Schema.optionalKey(Schema.String.check(Schema.isUUID())),
});
export type AgentdWorkspaceCredentialInput = typeof AgentdWorkspaceCredentialInput.Type;

export const AgentdWorkspaceCredential = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("state"),
    state: Schema.Literals(["ready", "not_set", "not_signed_in", "unknown", "set", "cleared"]),
    /** Engine's short reason when the item is not ready. */
    reason: Schema.NullOr(Schema.String),
    /**
     * Where a ready item comes from: the model's `workspace_key` (the gateway's), `person` (set by
     * you) or `sign_in`; the git identity's or GitHub's `console` or `person`. Absent when unsaid.
     */
    source: Schema.optionalKey(Schema.Literals(["workspace_key", "person", "sign_in", "console"])),
    /** Only on a check of the git identity or GitHub. */
    here: Schema.NullOr(AgentdWorkspaceCredentialHere),
  }),
  /** GitHub's one-time code, which the person enters at github.com/login/device. */
  Schema.Struct({
    kind: Schema.Literal("gitHubCode"),
    attempt: Schema.String,
    userCode: Schema.String.check(Schema.isPattern(/^[A-Z\d]{4}-[A-Z\d]{4}$/)),
  }),
  Schema.Struct({ kind: Schema.Literal("gitHubSignedIn"), login: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("error"), error: AgentdWorkspaceError }),
]);
export type AgentdWorkspaceCredential = typeof AgentdWorkspaceCredential.Type;

export const AgentdCloudEstimateInput = Schema.Struct({
  /** The tool the cloud job will run, as `agentd cloud estimate --tool` names it. */
  tool: Schema.Literals(["claude", "codex"]),
});
export type AgentdCloudEstimateInput = typeof AgentdCloudEstimateInput.Type;

/** What recent cloud jobs with this tool cost, from `agentd cloud estimate --json`. */
export const AgentdCloudEstimate = Schema.Struct({
  jobs: Schema.Number,
  lowUsd: Schema.Number,
  medianUsd: Schema.Number,
  highUsd: Schema.Number,
});
export type AgentdCloudEstimate = typeof AgentdCloudEstimate.Type;

export const AgentdCloudGitHubConnectResult = Schema.Union([
  Schema.Struct({ state: Schema.Literal("connected"), login: Schema.String }),
  Schema.Struct({ state: Schema.Literals(["denied", "expired", "failed"]) }),
]);
export type AgentdCloudGitHubConnectResult = typeof AgentdCloudGitHubConnectResult.Type;

export const AgentdCloudGitHubConnectInput = Schema.Struct({
  attempt: Schema.String.check(Schema.isUUID()),
});
export type AgentdCloudGitHubConnectInput = typeof AgentdCloudGitHubConnectInput.Type;

export const AgentdCloudGitHubPending = Schema.Struct({
  state: Schema.Literal("pending"),
  url: Schema.String.check(
    Schema.isPattern(/^https:\/\/console\.libraos\.com\/github\/connect\/ghc_[a-z\d_-]{1,128}$/i),
  ),
  code: Schema.String.check(Schema.isPattern(/^[A-Z\d]{4}-[A-Z\d]{4}$/)),
});

export const AgentdCloudGitHubConnect = Schema.Union([
  Schema.Struct({
    ...AgentdCloudGitHubPending.fields,
    attempt: AgentdCloudGitHubConnectInput.fields.attempt,
  }),
  AgentdCloudGitHubConnectResult,
]);
export type AgentdCloudGitHubConnect = typeof AgentdCloudGitHubConnect.Type;

export function isLibraosJobApi(url: string | null | undefined): boolean {
  return url != null && url.replace(/\/+$/, "") === "https://cloud-api.libraos.com";
}

/** One plan's credential as agentd reports it; the app never opens the file. */
export const AgentdCloudPlanState = Schema.Struct({
  /** The installed agentd takes this plan's jobs. */
  supported: Schema.Boolean,
  configured: Schema.Boolean,
  /** Null when agentd cannot say without a job. */
  valid: Schema.NullOr(Schema.Boolean),
  /** About when the credential runs out, YYYY-MM-DD. */
  expiresAbout: Schema.NullOr(Schema.String),
});
export type AgentdCloudPlanState = typeof AgentdCloudPlanState.Type;
export const AgentdCloudSubscription = Schema.Struct({
  claude: AgentdCloudPlanState,
  codex: AgentdCloudPlanState,
  /**
   * A server from before `planSetup` offers no setup on Windows; a configured plan still runs.
   * A client that sees `planSetup` reads this as false.
   */
  setupUnavailable: Schema.Boolean,
  /** The server takes `agentd.cloudPlanSetup`: it saves a pasted Claude token or uses `codexSignIn`. */
  planSetup: Schema.optionalKey(Schema.Boolean),
  /** Codex's own auth.json on this host, found while the ChatGPT plan isn't set up; agentd checks it. */
  codexSignIn: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type AgentdCloudSubscription = typeof AgentdCloudSubscription.Type;

/**
 * Sets a plan up through agentd. Claude: the token from `claude setup-token`, saved to a file only
 * this user can read. ChatGPT: the auth.json the server found itself, never a path the caller names.
 */
export const AgentdCloudPlanSetupInput = Schema.Union([
  Schema.Struct({
    plan: Schema.Literal("claude"),
    token: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)),
  }),
  Schema.Struct({ plan: Schema.Literal("codex") }),
]);
export type AgentdCloudPlanSetupInput = typeof AgentdCloudPlanSetupInput.Type;
export const AgentdCloudPlanSetupResult = Schema.Struct({});
export type AgentdCloudPlanSetupResult = typeof AgentdCloudPlanSetupResult.Type;
export const AgentdCloudPlanWindowName = Schema.Literals(["5h", "7d", "month"]);

/** The plan's allowance and any separate worker minutes, as `agentd cloud balance` reports them. */
export const AgentdCloudPlanUsage = Schema.Struct({
  name: Schema.NullOr(Schema.String),
  includedMinutes: Schema.NullOr(Schema.Number),
  usedMinutes: Schema.NullOr(Schema.Number),
  reservedMinutes: Schema.NullOr(Schema.Number),
  leftMinutes: Schema.NullOr(Schema.Number),
  usedPercent: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  reservedPercent: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  leftPercent: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  availableNowPercent: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  windows: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        name: AgentdCloudPlanWindowName,
        usedPercent: Schema.Number,
        resetsAt: Schema.NullOr(Schema.String),
      }),
    ),
  ),
  /** RFC 3339; null when agentd didn't give a valid one. */
  monthEndsAt: Schema.NullOr(Schema.String),
});
export type AgentdCloudPlanUsage = typeof AgentdCloudPlanUsage.Type;
export const AgentdCloudSetup = Schema.Struct({
  supported: Schema.Boolean,
  /**
   * agentd did not answer a cloud read: whether it has Cloud Workers, whether the account has a key,
   * or for an account that needs one whether and where it can set it up, is unknown. Retry.
   */
  unreachable: Schema.optionalKey(Schema.Boolean),
  /** git didn't answer for the checkout's origin (timeout, spawn error): retry, don't run here. */
  checkoutUnknown: Schema.optionalKey(Schema.Boolean),
  /**
   * True: agentd has `cloud setup`, so the app can install the account key. False: it can't, and
   * LibraOS Next on that environment needs an update first, unless `setupNeedsUpgrade` says agentd
   * does (a server from before that field said false for any agentd it couldn't read). Absent:
   * agentd didn't offer `cloud setup` (no answer, or none).
   */
  canConfigure: Schema.optionalKey(Schema.Boolean),
  /** agentd is older than `cloud setup` and isn't the desktop app's own: upgrading it adds setup. */
  setupNeedsUpgrade: Schema.optionalKey(Schema.Boolean),
  /** The Job API `cloud setup` sends the account key to; null when agentd didn't say. */
  setupUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** The hosted Job API and Engine can check the account's GitHub connection. */
  githubAvailable: Schema.optionalKey(Schema.Boolean),
  /** Engine places tasks itself (`--where`): absent on an older Engine. */
  routing: Schema.optionalKey(Schema.Boolean),
  /**
   * Run tasks on as Console tells Engine for its own Cloud Workers key, the account Engine routes
   * with, which can differ from the LibraOS sign-in. Null: no route block; absent: balance unread.
   */
  routeSetting: Schema.optionalKey(Schema.NullOr(Schema.Literals(["auto", "local"]))),
  /** `[cloud] model_access`: the model source Engine gives an automatic cloud task. */
  modelSource: Schema.optionalKey(
    Schema.NullOr(Schema.Literals(["console", "subscription", "byok"])),
  ),
  /** Null when this agentd has no subscription jobs or the balance was not read. */
  subscription: Schema.optionalKey(Schema.NullOr(AgentdCloudSubscription)),
  project: Schema.NullOr(Schema.String),
  balanceUsd: Schema.NullOr(Schema.Number),
  balanceText: Schema.NullOr(Schema.String),
  /**
   * Engine read the account with its Cloud Workers key, so it is signed in even when the balance is
   * null (Console withholds it from a key without the budget scope). Absent: not read, or older.
   */
  accountRead: Schema.optionalKey(Schema.Boolean),
  /** Absent when the balance was not read or the account has no plan. */
  plan: Schema.optionalKey(Schema.NullOr(AgentdCloudPlanUsage)),
  defaultBudget: Schema.NullOr(AgentdCloudBudget),
  problem: Schema.NullOr(Schema.Literals(["setup", "credit", "repository", "balance"])),
  /**
   * With `problem: "setup"`: the account key is installed, but the Job API refused it (401, unknown
   * to Console), so a new key may replace it. An older client sees only "setup", which is also true.
   */
  keyRejected: Schema.optionalKey(Schema.Boolean),
});
export type AgentdCloudSetup = typeof AgentdCloudSetup.Type;

/** A Cloud Workers account key for `agentd cloud setup`; goes to agentd's stdin only. */
export const AgentdCloudConfigureInput = Schema.Struct({
  key: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)),
  /** The Job API the user was shown; the key goes there and nowhere else. */
  url: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048)),
});
export type AgentdCloudConfigureInput = typeof AgentdCloudConfigureInput.Type;
export const AgentdCloudConfigured = Schema.Struct({
  balanceUsd: Schema.NullOr(Schema.Number),
});
export type AgentdCloudConfigured = typeof AgentdCloudConfigured.Type;

/** The model source Engine gives an automatic cloud task (`[cloud] model_access`). */
export const AgentdCloudModelSource = Schema.Literals(["console", "subscription", "byok"]);
export type AgentdCloudModelSource = typeof AgentdCloudModelSource.Type;
export const AgentdCloudModelSourceInput = Schema.Struct({ modelSource: AgentdCloudModelSource });
export type AgentdCloudModelSourceInput = typeof AgentdCloudModelSourceInput.Type;

/** A key file the user chose for Cloud Workers, checked on the environment's host. */
export const AgentdCloudKeyFileInput = Schema.Struct({ path: AgentdCloudKeyFile });
export type AgentdCloudKeyFileInput = typeof AgentdCloudKeyFileInput.Type;
export const AgentdCloudKeyFileCheck = Schema.Struct({
  /** Whose key the file holds, by its first bytes only; null when unreadable or unrecognised. */
  provider: Schema.NullOr(Schema.Literals(["anthropic", "openai"])),
  readable: Schema.Boolean,
  /** Other users can read or write it (never on Windows, where agentd checks no mode). */
  openToOthers: Schema.Boolean,
});
export type AgentdCloudKeyFileCheck = typeof AgentdCloudKeyFileCheck.Type;

interface CloudKeyFileEntry {
  readonly anthropic?: string;
  readonly openai?: string;
  readonly anthropicSavedAt?: number;
  readonly openaiSavedAt?: number;
}
type CloudKeyFiles = Readonly<Record<string, CloudKeyFileEntry>>;

/**
 * Settings to store with each provider's BYOK path the newer of stored and incoming, by when it
 * was remembered, so a window saving from an old snapshot (a budget edit, say) can't restore a
 * path another window replaced, nor erase one it added. A tie keeps the stored path.
 */
export function withStoredCloudKeyFiles<S extends { readonly agentdCloudKeyFiles: CloudKeyFiles }>(
  stored: { readonly agentdCloudKeyFiles: CloudKeyFiles } | null,
  incoming: S,
): S {
  if (stored === null) return incoming;
  const merged: Record<string, CloudKeyFileEntry> = { ...stored.agentdCloudKeyFiles };
  for (const [environment, files] of Object.entries(incoming.agentdCloudKeyFiles)) {
    const entry: { -readonly [K in keyof CloudKeyFileEntry]: CloudKeyFileEntry[K] } = {
      ...merged[environment],
    };
    for (const provider of ["anthropic", "openai"] as const) {
      const at = `${provider}SavedAt` as const;
      const path = files[provider];
      if (path === undefined) continue;
      if (entry[provider] !== undefined && (files[at] ?? 0) <= (entry[at] ?? 0)) continue;
      entry[provider] = path;
      if (files[at] === undefined) delete entry[at];
      else entry[at] = files[at];
    }
    merged[environment] = entry;
  }
  return { ...incoming, agentdCloudKeyFiles: merged };
}

/** The terminal command that makes a key file private, its path quoted for a POSIX shell. */
export function chmodPrivateCommand(path: string): string {
  const word = /^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`;
  return `chmod 600 ${word}`;
}

/**
 * A finished cloud task's pushed branch, compared in a checkout whose origin is its repository, or
 * the task's own branch in that checkout when GitHub doesn't have it (an uploaded job).
 */
export const AgentdCloudReviewInput = Schema.Struct({ id: AgentdHandoffId, cwd: AbsolutePath });
export type AgentdCloudReviewInput = typeof AgentdCloudReviewInput.Type;
export const AgentdCloudReview = Schema.Struct({
  branch: Schema.String,
  /**
   * The branch's changes as a unified diff: from GitHub against the repository's default branch,
   * or from the checkout's own branch against the commit the checkout has checked out.
   */
  patch: Schema.String,
  truncated: Schema.Boolean,
  /** Absent from a server that only reads GitHub. */
  source: Schema.optionalKey(Schema.Literals(["github", "local"])),
  /** An uploaded job's branch, compared from the commit it went up as: its own changes only. */
  uploaded: Schema.optionalKey(Schema.Boolean),
});
export type AgentdCloudReview = typeof AgentdCloudReview.Type;
/** The size a chat draft gives a task; it only chooses which of agentd's estimates to use. */
export const AgentdTaskSize = Schema.Literals(["small", "feature", "complex", ""]);
export type AgentdTaskSize = typeof AgentdTaskSize.Type;
export const AgentdTaskDefaultsInput = Schema.Struct({
  cwd: AbsolutePath,
  size: AgentdTaskSize,
});
export type AgentdTaskDefaultsInput = typeof AgentdTaskDefaultsInput.Type;
/** What `agentd handoff estimate` says similar past jobs cost, in dollars. */
export const AgentdTaskEstimate = Schema.Struct({
  type: Schema.Literals(["small", "feature", "complex", "implement"]),
  low: Schema.Number,
  median: Schema.Number,
  high: Schema.Number,
  jobs: Schema.Number,
});
export type AgentdTaskEstimate = typeof AgentdTaskEstimate.Type;
export const AgentdTaskDefaults = Schema.Struct({
  /** Null when agentd has too few past jobs of the type, or cannot estimate. */
  estimate: Schema.NullOr(AgentdTaskEstimate),
  /** A check command suggested from the project's files on the environment's host. */
  check: Schema.NullOr(Schema.String),
});
export type AgentdTaskDefaults = typeof AgentdTaskDefaults.Type;

// Shell syntax that opens a command rather than naming a program: no lookup answers for these.
const SHELL_WORDS = new Set([
  "!",
  "if",
  "then",
  "else",
  "elif",
  "fi",
  "for",
  "while",
  "until",
  "do",
  "done",
  "case",
  "esac",
  "select",
  "function",
  "time",
  "coproc",
]);

/**
 * The first program a shell check runs, past a leading `cd DIR &&` and assignments, as Engine's
 * dispatch reads it (dispatchCheckCommand); empty when the shell would have to expand it first.
 */
export function checkProgramName(check: string): string {
  let words = check.trim().split(/\s+/).filter(Boolean);
  while (words.length > 2 && words[0] === "cd" && words[2] === "&&") words = words.slice(3);
  while (words.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!)) {
    if (/["']/.test(words[0]!)) return "";
    words = words.slice(1);
  }
  const name = words[0] ?? "";
  if (SHELL_WORDS.has(name)) return "";
  return /[|&;()<>`$"'\\*?[\]{}~]/.test(name) && name !== "[" ? "" : name;
}

export const AgentdCheckProgramInput = Schema.Struct({
  cwd: AbsolutePath,
  check: Schema.String.check(Schema.isMaxLength(8192)),
});
export type AgentdCheckProgramInput = typeof AgentdCheckProgramInput.Type;
/**
 * What the lookup of the check's first program found, as Engine's dispatch would: "available" when
 * it runs, else why a local worker can't run it. Null when the lookup can't tell (Windows, a
 * program the shell expands, a folder outside the app's projects, a failed lookup).
 */
export const AgentdCheckProgram = Schema.NullOr(
  Schema.Struct({
    command: Schema.String,
    kind: Schema.Literals(["on-path", "file", "available"]),
    /** Engine's wording, the PATH searched included. */
    message: Schema.String,
  }),
);
export type AgentdCheckProgram = typeof AgentdCheckProgram.Type;

export const AgentdFolderGitInput = Schema.Struct({ cwd: AbsolutePath });
export type AgentdFolderGitInput = typeof AgentdFolderGitInput.Type;
export const AgentdFolderGit = Schema.Struct({
  /** The folder is in a Git repository, and its machine has no working Git to read it with. */
  needsGit: Schema.Boolean,
});
export type AgentdFolderGit = typeof AgentdFolderGit.Type;

export const AgentdGitIdentityInput = Schema.Struct({ cwd: AbsolutePath });
export type AgentdGitIdentityInput = typeof AgentdGitIdentityInput.Type;
/** `git config user.name` / `user.email` as Git resolves them in the folder; "" when unset. */
export const AgentdGitIdentity = Schema.Struct({ name: Schema.String, email: Schema.String });
export type AgentdGitIdentity = typeof AgentdGitIdentity.Type;
const GitIdentityText = Schema.String.check(
  Schema.isMaxLength(200),
  Schema.isPattern(/^[^\0\r\n]*\S[^\0\r\n]*$/),
);
export const AgentdSetGitIdentityInput = Schema.Struct({
  name: GitIdentityText,
  email: GitIdentityText,
});
export type AgentdSetGitIdentityInput = typeof AgentdSetGitIdentityInput.Type;

export const AgentdTaskOthersInput = Schema.Struct({
  cwd: AbsolutePath,
  issue: Schema.NullOr(IssueRef),
});
export type AgentdTaskOthersInput = typeof AgentdTaskOthersInput.Type;

export const AgentdTaskOther = Schema.Struct({
  person: Schema.NullOr(Schema.String),
  work: Schema.NullOr(Schema.String),
  activity: Schema.NullOr(Schema.String),
  paths: Schema.Array(Schema.String),
});
export type AgentdTaskOther = typeof AgentdTaskOther.Type;
/** This environment as a team node: `agentd worker --accept-server-work`, run by the server. */
export const AgentdTeamNodeState = Schema.Literals(["off", "waiting", "working", "failed"]);
export type AgentdTeamNodeState = typeof AgentdTeamNodeState.Type;

export const AgentdTeamNodeStatus = Schema.Struct({
  on: Schema.Boolean,
  tool: Schema.NullOr(AgentdWorkerTool),
  repo: Schema.NullOr(Schema.String),
  state: AgentdTeamNodeState,
  /** The task the node's worker leased, while working. */
  task: Schema.NullOr(Schema.String),
  /** What agentd said when the worker failed or ended. */
  note: Schema.NullOr(Schema.String),
  /** Installed agents supported as Engine workers. */
  tools: Schema.Array(AgentdWorkerTool),
});
export type AgentdTeamNodeStatus = typeof AgentdTeamNodeStatus.Type;

export const AgentdTeamNodeInput = Schema.Struct({
  on: Schema.Boolean,
  tool: AgentdWorkerTool,
  repo: AbsolutePath,
  /** A worker enrolment ticket, if agentd needs one; goes to agentd's stdin only. */
  ticket: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
});
export type AgentdTeamNodeInput = typeof AgentdTeamNodeInput.Type;

/** The agreement this agentd carries (`agentd eula`), shown before `agentd init` accepts it. */
export const AgentdEula = Schema.Struct({
  /** As the text names it ("3.5"); null when it names none. */
  version: Schema.NullOr(Schema.String),
  text: Schema.String,
  /** Of `text`: accepting names it, so only the text shown is accepted. Absent from an older server. */
  sha256: Schema.optionalKey(AgentdSha256),
});
export type AgentdEula = typeof AgentdEula.Type;

/** The person's click on the agreement shown to them; nothing else is set up with it. */
export const AgentdAcceptEulaInput = Schema.Struct({ sha256: AgentdSha256 });
export type AgentdAcceptEulaInput = typeof AgentdAcceptEulaInput.Type;

/** The environment's `agentd init` run, started by the person's Accept. */
export const AgentdSetupState = Schema.Struct({
  phase: Schema.Literals(["idle", "running", "succeeded", "failed"]),
  /** Counts the runs since the server started, so a client follows the run its click began. */
  attempt: Schema.Number,
  /** What init printed, escape sequences removed; the tail when long. */
  output: Schema.String,
  exitCode: Schema.NullOr(Schema.Number),
  /** Why the app ended init: it asked something besides the EULA, ran too long, or did not start. */
  stopped: Schema.NullOr(Schema.Literals(["prompt", "timeout", "spawn"])),
  /** The person chose a permission mode but this agentd's init takes no `--permission-mode`. */
  permissionModeIgnored: Schema.optionalKey(Schema.Boolean),
});
export type AgentdSetupState = typeof AgentdSetupState.Type;

/** How much agentd's workers may do without asking (`[dispatch] permission_mode`). */
export const AgentdPermissionMode = Schema.Literals(["guarded", "yolo"]);
export type AgentdPermissionMode = typeof AgentdPermissionMode.Type;

export const AgentdSetupStartInput = Schema.Struct({
  /** Asked at first setup only; agentd refuses the flag once a config exists. */
  permissionMode: Schema.optionalKey(AgentdPermissionMode),
});
export type AgentdSetupStartInput = typeof AgentdSetupStartInput.Type;

/** The mode as agentd holds it; the app keeps no copy. */
export const AgentdPermissionModeState = Schema.Struct({
  /** The global mode; null when this agentd does not report one. */
  mode: Schema.NullOr(AgentdPermissionMode),
  /** A role or repository set to yolo runs its workers without asking whatever the global mode. */
  scopedYolo: Schema.Boolean,
});
export type AgentdPermissionModeState = typeof AgentdPermissionModeState.Type;

/** One recurring problem the local self-check found on this machine, already redacted by agentd. */
export const AgentdSelfcheckProblem = Schema.Struct({
  fingerprint: Schema.String,
  kind: Schema.String,
  title: Schema.String,
  count: Schema.Number,
  first: Schema.String,
  latest: Schema.String,
  versions: Schema.Array(Schema.String),
  samples: Schema.Array(Schema.String),
});
export type AgentdSelfcheckProblem = typeof AgentdSelfcheckProblem.Type;

export const AgentdSelfcheck = Schema.Struct({
  /** off: the setting is off; doNotTrack: DO_NOT_TRACK is set. Either way nothing was read. */
  state: Schema.Literals(["off", "doNotTrack", "on"]),
  /** The window read, as agentd printed it; null unless on. */
  since: Schema.NullOr(Schema.String),
  until: Schema.NullOr(Schema.String),
  /** Most frequent first. */
  problems: Schema.Array(AgentdSelfcheckProblem),
  /** What Send would send, byte for byte; null unless on. */
  report: Schema.NullOr(Schema.String),
  /** Reports this install may still send today. */
  reportsLeftToday: Schema.Number,
});
export type AgentdSelfcheck = typeof AgentdSelfcheck.Type;

/** The report text the person was shown; the server refuses anything a report may not hold. */
export const AgentdSelfcheckSendInput = Schema.Struct({
  report: Schema.String.check(Schema.isMaxLength(8192)),
});
export type AgentdSelfcheckSendInput = typeof AgentdSelfcheckSendInput.Type;

export const AgentdSelfcheckSent = Schema.Struct({ reportsLeftToday: Schema.Number });
export type AgentdSelfcheckSent = typeof AgentdSelfcheckSent.Type;

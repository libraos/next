import type {
  AgentdApproval,
  AgentdApprovalListJson,
  AgentdDoctorJson,
  AgentdHandoffListJsonRow,
  AgentdHandoffProgressJson,
  AgentdHandoffShowJson,
  AgentdHolder,
  AgentdInboxItem,
  AgentdInboxListJson,
  AgentdPerson,
  AgentdProgressEvent,
  AgentdRunsOn,
  AgentdStatus,
  AgentdTask,
  AgentdTaskChanges,
  AgentdTaskProgress,
  AgentdTaskRow,
  AgentdUserListJson,
  AgentdWhoJson,
  AgentdWorkerTool,
} from "@t3tools/contracts/agentd";

import { isFailedCheck } from "@t3tools/shared/agentdThreadTask";
import { cloudJobNote } from "./agentdCloud.ts";
import { cloudPullRequest } from "./agentdCloudReview.ts";
import { CLOUD_REASONS, cloudGitHubRefusal } from "./cloudFailure.ts";
import { uploadedResult } from "./uploadedResult.ts";

const AGENT_TOOLS: ReadonlyArray<AgentdWorkerTool> = [
  "claude",
  "codex",
  "opencode",
  "pi",
  "antigravity",
];
const WORKER_TOOLS = new Set<string>(AGENT_TOOLS);

// agentd names a session after its tool: "codex-615065aa16".
function toolOfSession(session: string | null | undefined): string | null {
  const tool = session?.match(/^([a-z]+)-[0-9a-f]+$/)?.[1];
  return tool !== undefined && WORKER_TOOLS.has(tool) ? tool : null;
}

type PlacementJson = string | { readonly kind: string; readonly name: string } | null | undefined;

// Only a workspace's name: the label comes from a machine tasks run in.
const WORKSPACE_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

function nonEmpty(value: string | null | undefined): string | null {
  return value === undefined || value === null || value === "" ? null : value;
}

/** A page the app may open in the browser: http(s) only, never another scheme. */
function webUrl(value: string | null | undefined): string | null {
  if (!value || value.length > 2000) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

function endpointOrigin(value: string | null | undefined): string | null {
  if (!value || value.length > 2000) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

// doctor's `${tool}-mcp` check fails alike for "never registered" and for this; only the detail
// tells them apart. The command is Go-quoted, so a Windows path carries escaped backslashes.
const STALE_COMMAND = /^server \S+ runs "(?:[^"\\]|\\.)*", which is not there$/;

function isStaleCommandDetail(detail: string | undefined): boolean {
  return detail !== undefined && STALE_COMMAND.test(detail.trim());
}

/** The agents whose agentd MCP registration runs a command that is no longer there. */
export function staleRegistrations(doctor: AgentdDoctorJson): AgentdWorkerTool[] {
  return AGENT_TOOLS.filter((tool) =>
    doctor.checks.some(
      (check) =>
        check.id === `${tool}-mcp` && check.status === "fail" && isStaleCommandDetail(check.detail),
    ),
  );
}

/** doctor's config check says the root has no config.toml yet: init still takes a permission mode. */
function firstSetup(doctor: AgentdDoctorJson): boolean {
  const detail = doctor.checks.find((check) => check.id === "config")?.detail ?? "";
  return /\bno config\.toml\b/.test(detail);
}

/** The EULA version doctor's activation check says is accepted; false: none is; null: it does not say. */
export function acceptedEula(doctor: AgentdDoctorJson): string | false | null {
  const detail = doctor.checks.find((check) => check.id === "activation")?.detail ?? "";
  if (/\bEULA is not accepted\b/.test(detail)) return false;
  return /\bEULA (\S+) accepted\b/.exec(detail)?.[1] ?? null;
}

/** The version `agentd eula` names in its text ("Version 3.5 of November 13, 2026."). */
export function eulaVersion(text: string): string | null {
  return /^Version (\S+) of\b/m.exec(text)?.[1] ?? null;
}

// agentd saves "eula-draft-3.5" for the agreement whose text says "Version 3.5"; compare the numbers.
function sameEula(saved: string, carried: string | null): boolean {
  const number = (value: string) => /(\d+(?:\.\d+)*)$/.exec(value)?.[1] ?? null;
  const a = number(saved);
  const b = carried === null ? null : number(carried);
  return a === null || b === null || a === b;
}

/** Set up for the app: agentd's own answer, and the EULA this agentd carries accepted. */
export function agentdStatus(
  version: string,
  doctor: AgentdDoctorJson,
  carriedEula: string | null = null,
): AgentdStatus {
  const accepted = acceptedEula(doctor);
  const serverDetail = doctor.checks.find((check) => check.id === "server")?.detail;
  const teamServer = serverDetail?.startsWith("not joined to an agentd server:")
    ? null
    : serverDetail?.match(/^(https?:\/\/\S+): device /)?.[1];
  return {
    version: version.trim(),
    ok: doctor.ok ?? doctor.checks.every((check) => check.status !== "fail"),
    setUp:
      (doctor.set_up ?? true) &&
      accepted !== false &&
      (accepted === null || sameEula(accepted, carriedEula)),
    ...(teamServer === undefined ? {} : { teamServer }),
    firstSetup: firstSetup(doctor),
    checks: doctor.checks.map((check) => ({
      id: check.id,
      status: check.status,
      detail: check.detail ?? null,
      fix: check.fix ?? null,
    })),
  };
}

/** Engine's routing on a task (`placement`, `route_reason`, `route_where`), when it has any. */
export function routeFields(json: {
  readonly placement?: PlacementJson;
  readonly route_reason?: string | null;
  readonly route_where?: string | null;
}): Pick<AgentdTaskRow, "placement" | "routeReason" | "routeWhere" | "workspace"> {
  const placement = typeof json.placement === "string" ? nonEmpty(json.placement) : null;
  const workspace =
    typeof json.placement === "object" &&
    json.placement?.kind === "workspace" &&
    WORKSPACE_NAME.test(json.placement.name)
      ? json.placement.name
      : null;
  const reason = nonEmpty(json.route_reason);
  const where = nonEmpty(json.route_where);
  return {
    ...(placement === "cloud" || placement === "local" ? { placement } : {}),
    ...(reason === null ? {} : { routeReason: reason }),
    ...(where === null ? {} : { routeWhere: where }),
    ...(workspace === null ? {} : { workspace }),
  };
}

export function agentdTaskRow(row: AgentdHandoffListJsonRow): AgentdTaskRow {
  const cloudState = nonEmpty(row.cloud_state);
  const node = row.claimer?.match(/^wrk-(.+)$/)?.[1];
  const runsOn = cloudState !== null ? "cloud" : node === undefined ? "local" : "team";
  const workerName = node ?? nonEmpty(row.claimer_user) ?? nonEmpty(row.claimer);
  return {
    id: row.id,
    title: nonEmpty(row.title) ?? row.goal ?? "",
    state: row.state,
    workerState: nonEmpty(row.worker_state) ?? cloudState,
    workerRunning: row.worker_running === true,
    ...(nonEmpty(row.a2a_state) === null ? {} : { a2aState: nonEmpty(row.a2a_state) }),
    workerTool: toolOfSession(row.claimer),
    ...(workerName === null || runsOn === "cloud" ? {} : { workerName }),
    ...(nonEmpty(row.worker_cwd) === null ? {} : { workerCwd: nonEmpty(row.worker_cwd) }),
    runsOn,
    project: nonEmpty(row.project),
    issue: nonEmpty(row.issue),
    started: null,
    branch: null,
    updated: nonEmpty(row.updated),
    ...(cloudState === null ? {} : { cloudState, cloudUsd: row.cloud_usd ?? null }),
    ...routeFields(row),
  };
}

type ProgressEventJson = NonNullable<AgentdHandoffProgressJson["events"]>[number];

/** One of Engine's progress events, or null for one without a sequence number or any text. */
function progressEvent(json: ProgressEventJson | null | undefined): AgentdProgressEvent | null {
  const text = json?.text?.trim() ?? "";
  if (json?.seq == null || !Number.isSafeInteger(json.seq) || text === "") return null;
  return { seq: json.seq, at: nonEmpty(json.at), phase: json.phase?.trim() ?? "", text };
}

/** `handoff progress --json` as the card reads it, with the sequence number to ask after next. */
export function taskProgress(
  json: AgentdHandoffProgressJson,
  after: number,
): AgentdTaskProgress & { readonly next: number; readonly unsupported: boolean } {
  const events = (json.events ?? []).flatMap((event) => {
    const read = progressEvent(event);
    return read === null || read.seq <= after ? [] : [read];
  });
  const last = events.reduce((max, event) => Math.max(max, event.seq), after);
  const next =
    json.next != null && Number.isSafeInteger(json.next) && json.next >= last ? json.next : last;
  return { state: nonEmpty(json.state), events, next, unsupported: json.unsupported === true };
}

function taskChanges(json: AgentdHandoffShowJson["worker_changes"]): AgentdTaskChanges | null {
  const counts = [json?.files, json?.additions, json?.deletions];
  if (!counts.every((count) => count != null && Number.isSafeInteger(count) && count >= 0))
    return null;
  const [files, additions, deletions] = counts as [number, number, number];
  return { files, additions, deletions };
}

function optionalReport(note: string | null | undefined): { report?: string } {
  const report = nonEmpty(note);
  return report === null ? {} : { report };
}

function optionalWait(show: AgentdHandoffShowJson): { waitingFor?: string } {
  const wait = show.worker_state === "blocked" ? nonEmpty(show.worker_wait) : null;
  return wait === null ? {} : { waitingFor: wait };
}

function runsOn(show: AgentdHandoffShowJson): AgentdRunsOn {
  if ((nonEmpty(show.cloud?.state) ?? nonEmpty(show.cloud_state)) !== null) return "cloud";
  return nonEmpty(show.lease_device) === null ? "local" : "team";
}

function queuePickup(
  show: AgentdHandoffShowJson,
  viewer: string | null,
): AgentdTask["queuePickup"] {
  if (show.state !== "offered") return undefined;
  const recipient = nonEmpty(show.to_user);
  if (show.to_session !== "any" || (recipient !== null && recipient !== viewer)) return "recipient";
  if (show.required_labels?.length || nonEmpty(show.body?.labels) !== null) return "remote";
  if (
    recipient !== null ||
    !show.project ||
    show.worker_cwd ||
    show.role ||
    show.dispatched ||
    show.cloud_state ||
    show.cloud?.state ||
    show.parked ||
    !show.queue_reason
  ) {
    return undefined;
  }
  // Core also reports gates before checking the worker census.
  return /^(?:awaiting eligible worker poll$|worker drain:|no matching node takes server work now:|(?:worker|verification) capacity limit:|worker concurrency limit: all matching workers are full$)/.test(
    show.queue_reason,
  )
    ? "remote"
    : undefined;
}

export function queuedStartFolder(show: AgentdHandoffShowJson): string | null {
  return nonEmpty(show.worker_cwd) ?? nonEmpty(show.origin?.dir);
}

/**
 * A task `new --no-start` made and holds for the dispatch that follows it, as Core reads one:
 * offered with its start tool named, never dispatched, and nothing working on it.
 */
export function heldOffer(show: AgentdHandoffShowJson): boolean {
  return (
    show.state === "offered" &&
    nonEmpty(show.start_tool) !== null &&
    nonEmpty(show.worker) === null &&
    nonEmpty(show.worker_tool) === null &&
    !show.dispatched &&
    !show.claimer &&
    !show.worker_running &&
    nonEmpty(show.worker_state) === null &&
    !show.parked &&
    show.budget_state !== "stopped" &&
    show.budget_state !== "budget_exceeded" &&
    show.to_session === "any" &&
    runsOn(show) === "local"
  );
}

/**
 * A task whose last worker did not start or exited before claiming it (Claude Code refusing an
 * untrusted folder), which Engine's own Start again dispatches again on the same task: offered to
 * any session, nothing running or holding it, and not parked, stopped at its budget or in the cloud.
 */
export function failedStart(show: AgentdHandoffShowJson): boolean {
  return (
    show.state === "offered" &&
    (show.worker_state === "gone" || !!show.dispatch_failed) &&
    !show.claimer &&
    !show.worker_running &&
    !show.parked &&
    show.budget_state !== "stopped" &&
    show.budget_state !== "budget_exceeded" &&
    show.to_session === "any" &&
    !show.required_labels?.length &&
    runsOn(show) === "local"
  );
}

// The kinds an Engine from before `not_started` (libraos/core#2262) parks a refused start under, as
// "waiting for readiness: KIND: WHY" (its workerready.go), and that field's code for each.
const READINESS_PARK =
  /^waiting for readiness: (trust|codex_sandbox|codex_approval|provider)\b(?:: )?/;
const READINESS_CODES: Record<string, string> = {
  trust: "folder_not_trusted",
  codex_sandbox: "codex_sandbox_read_only",
  codex_approval: "codex_not_approved",
  provider: "provider_not_bound",
};
// A worker tool that is not signed in parks apart (its workerlogin.go); the note tells a start
// from a worker that lost its sign-in on the way.
const SIGN_IN_NOTE = "auth_required:preflight";
const SIGN_IN_PARK = /^auth required: /;

interface StartRefusal {
  readonly code: string | null;
  readonly message: string | null;
  readonly since: string | null;
}

/** Why Engine holds an offered task whose start it refused, until the cause is gone; else null. */
function startRefusal(show: AgentdHandoffShowJson): StartRefusal | null {
  if (show.state !== "offered" || show.worker_running) return null;
  const said = show.not_started;
  if (said != null)
    return {
      code: nonEmpty(said.reason_code),
      message: nonEmpty(said.message),
      since: nonEmpty(said.since),
    };
  const parked = nonEmpty(show.parked) ?? "";
  const since = nonEmpty(show.worker_blocked_at);
  const kind = READINESS_PARK.exec(parked)?.[1];
  if (kind !== undefined)
    return {
      code: READINESS_CODES[kind] ?? null,
      message: nonEmpty(parked.replace(READINESS_PARK, "")),
      since,
    };
  return show.worker_note === SIGN_IN_NOTE && SIGN_IN_PARK.test(parked)
    ? { code: "not_signed_in", message: nonEmpty(parked.replace(SIGN_IN_PARK, "")), since }
    : null;
}

export function refusedStart(show: AgentdHandoffShowJson): boolean {
  return startRefusal(show) !== null;
}

/**
 * Whether a task that waited to start has a worker by now. `handoff show` has no worker_running
 * (Engine sets it on list rows only): a claim says so, or a dispatch that did not fail and whose
 * worker Engine has not marked since.
 */
export function startedSince(show: AgentdHandoffShowJson): boolean {
  if (show.state === "claimed" || show.state === "done" || show.state === "delivered") return true;
  return (
    show.state === "offered" &&
    nonEmpty(show.dispatched) !== null &&
    !show.dispatch_failed &&
    nonEmpty(show.worker_state) === null &&
    nonEmpty(show.parked) === null
  );
}

// Core's lease and command parks clear through unpark and command approval, respectively.
const DISPATCH_PROBLEM = /^(?:error: )?dispatch (?:failed|readiness)\b/i;

function requiredParkAction(reason: string): AgentdTask["parkAction"] {
  if (/^(?:breaker|budget|undelivered|diverged): /.test(reason)) return "unpark";
  if (reason.startsWith("repository command: ")) return "approval";
  return undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * What a plan's task cost by itself. Engine's table covers the whole plan, with a line for each
 * attempt of each task. As in Engine's own total, one unpriced line makes the amount unknown, and so
 * does a line or section in a shape not known here, null too: it could be this task's. Only a worker line can
 * lack `usd` or `job`: worker time has no price here, and the foreman's line is of no one task.
 */
function planTaskCost(show: AgentdHandoffShowJson): number | null {
  let sum: number | null = null;
  for (const kind of ["inference", "worker", "workspace"] as const) {
    const section = show.cost?.[kind];
    if (section === undefined) continue;
    if (!isRecord(section)) return null;
    const { items } = section;
    if (items === undefined) continue;
    if (!Array.isArray(items)) return null;
    for (const line of items) {
      if (!isRecord(line)) return null;
      const { job, usd } = line;
      if (typeof job !== "string" && (kind !== "worker" || job !== undefined)) return null;
      if (job !== show.id || (kind === "worker" && usd === undefined)) continue;
      if (typeof usd !== "number") return null;
      sum = (sum ?? 0) + usd;
    }
  }
  return sum;
}

/** Engine writes this on the root it makes for `handoff_plan`; other handoffs can have children too. */
const PLAN_ROOT_STATE = /^plan of (\d+) tasks?\b/;

/** A plan's task has its own cost. Its root does no work: it holds the tasks and what they cost together. */
function costFields(
  show: AgentdHandoffShowJson,
): Pick<AgentdTask, "costUsd" | "planId" | "planTasks" | "planTaskCount" | "planCostUsd"> {
  const total = show.cost?.total?.usd ?? null;
  const planId = nonEmpty(show.plan_root);
  if (planId !== null) return { costUsd: planTaskCost(show), planId };
  const count = PLAN_ROOT_STATE.exec(show.body?.state ?? "")?.[1];
  if (count === undefined) return { costUsd: total };
  const children = Array.isArray(show.children) ? show.children : [];
  return {
    costUsd: null,
    planTasks: [...new Set(children.filter((id) => typeof id === "string"))],
    planTaskCount: Number(count),
    ...(total === null ? {} : { planCostUsd: total }),
  };
}

export function agentdTask(show: AgentdHandoffShowJson, viewer: string | null): AgentdTask {
  const goal = show.body?.goal ?? "";
  const verdict = show.verdict ?? null;
  // Core's verdict names a check only once the task is done; a stuck one has its worker's run.
  const workerCheck = nonEmpty(
    show.results?.findLast(
      ({ check_result }) => nonEmpty(check_result) && check_result !== "not run",
    )?.check_result,
  );
  // Results are oldest first: an earlier failure past a later "not run" is a superseded attempt.
  const lastCheck = nonEmpty(show.results?.at(-1)?.check_result);
  const a2aState = nonEmpty(show.a2a_state);
  const cloudState = nonEmpty(show.cloud?.state) ?? nonEmpty(show.cloud_state);
  const modelAccess = nonEmpty(show.body?.model_access);
  const cloudMessages = [show.cloud?.reason, show.cloud?.result, show.cloud?.note, show.parked];
  const cloudNote = cloudJobNote(cloudState, cloudMessages);
  const githubRefusal = cloudMessages
    .map((message) => (message ? cloudGitHubRefusal(message) : null))
    .find((reason) => reason !== null);
  const costUrl = webUrl(show.cloud?.cost_url);
  const endpoint = modelAccess === "byok" ? endpointOrigin(show.cloud?.model_endpoint) : null;
  const progress = progressEvent(show.cloud?.progress_latest);
  const changes = taskChanges(show.worker_changes);
  const pickup = queuePickup(show, viewer);
  const queueReason = nonEmpty(show.queue_reason);
  const refusal = startRefusal(show);
  // Its own park is the refusal, which startProblem says.
  const parked = refusal === null ? nonEmpty(show.parked) : null;
  const parkAction = parked === null ? undefined : requiredParkAction(parked);
  const queueBlock =
    show.state === "offered" &&
    queueReason !== null &&
    /^(?:spec before code:|(?:project|person) concurrency limit:)/.test(queueReason)
      ? queueReason
      : null;
  // A direct claim writes an empty-note transition without dispatch or lease timestamps.
  const claim = show.history?.findLast(
    (event) => event.state === "claimed" && event.note === "" && !event.kind,
  );
  // Core can log diagnostics against an offer without requeueing it.
  const history = show.history ?? [];
  const lastNonOffer = history.findLastIndex((event) => !event.kind && event.state !== "offered");
  // Engine writes a refused start to the worker note and to history ("dispatch readiness: …").
  const refusedEvent =
    show.state === "offered"
      ? history.slice(lastNonOffer + 1).findLast((event) => DISPATCH_PROBLEM.test(event.note ?? ""))
      : undefined;
  const startProblem =
    show.state === "offered"
      ? (refusal?.message ??
        refusal?.code ??
        nonEmpty(show.worker_note) ??
        nonEmpty(refusedEvent?.note))
      : null;
  const startProblemCode = refusal?.code ?? null;
  const startProblemAt =
    startProblem === null ? null : (refusal?.since ?? nonEmpty(refusedEvent?.created));
  // Diagnostics carry a kind; a claim is logged as a transition to claimed.
  const workedOn =
    history.some((event) => !event.kind && event.state === "claimed") ||
    (show.results ?? []).some(({ diff_stat }) => nonEmpty(diff_stat) !== null);
  const queuedSince =
    show.state === "offered" && lastNonOffer >= 0
      ? nonEmpty(
          history.slice(lastNonOffer + 1).find((event) => !event.kind && event.state === "offered")
            ?.created,
        )
      : null;
  return {
    id: show.id,
    title: nonEmpty(show.title) ?? goal,
    goal,
    state: show.state,
    workerState: nonEmpty(show.worker_state),
    ...(show.worker_running === undefined ? {} : { workerRunning: show.worker_running }),
    ...(a2aState === null ? {} : { a2aState }),
    workerTool:
      nonEmpty(show.worker_tool) ??
      nonEmpty(show.start_tool) ??
      (show.state === "offered" ? nonEmpty(show.worker) : null),
    runsOn: runsOn(show),
    accept: show.accept ?? [],
    check: nonEmpty(show.check_cmd),
    verdict:
      verdict === null
        ? // A finished task without Core's verdict still shows its last worker's failed check.
          (show.state === "done" || show.state === "delivered") &&
          lastCheck !== null &&
          isFailedCheck(lastCheck)
          ? { verdict: "act", check: lastCheck, delivery: null, next: null }
          : null
        : {
            verdict: verdict.verdict,
            check: verdict.check ?? workerCheck,
            delivery: verdict.delivery ?? null,
            next: verdict.next ?? null,
          },
    ...costFields(show),
    costEstimate: show.cost?.total?.estimate === true,
    budget: nonEmpty(show.budget),
    budgetState: nonEmpty(show.budget_state),
    ...(nonEmpty(show.takeover) === null ? {} : { takenOver: true }),
    branch: nonEmpty(show.worker_branch) ?? nonEmpty(show.lease_branch),
    note: cloudNote ?? nonEmpty(show.worker_note) ?? nonEmpty(show.close_reason),
    ...optionalReport(show.report_note),
    ...(progress === null ? {} : { progress }),
    ...(changes === null ? {} : { changes }),
    // No worker is there to wait: worker_wait then repeats the refusal, with the folder's path.
    ...(refusal === null ? optionalWait(show) : {}),
    project: nonEmpty(show.project),
    hasLog: nonEmpty(show.worker_log) !== null,
    started:
      nonEmpty(show.dispatched) ??
      nonEmpty(show.lease_started) ??
      nonEmpty(claim?.created) ??
      (cloudState === null ? null : nonEmpty(show.created)),
    ...(nonEmpty(show.created) === null ? {} : { created: nonEmpty(show.created) }),
    ...(queuedSince === null ? {} : { queuedSince }),
    ...(parked === null ? {} : { parked }),
    ...(parkAction === undefined ? {} : { parkAction }),
    ...(pickup === undefined ? {} : { queuePickup: pickup }),
    ...(queueBlock === null ? {} : { queueBlock }),
    ...(startProblem === null ? {} : { startProblem }),
    ...(startProblemCode === null ? {} : { startProblemCode }),
    ...(startProblemAt === null ? {} : { startProblemAt }),
    ...(startProblem === null ||
    (nonEmpty(show.dispatch_retry_at) === null && startProblemCode !== "parent_not_started")
      ? {}
      : { startRetries: true as const }),
    ...(workedOn ? { workedOn } : {}),
    updated: nonEmpty(show.updated),
    ...routeFields(show),
    ...uploadedResult(show),
    ...(cloudState === null
      ? {}
      : {
          cloud: {
            state: cloudState,
            modelAccess:
              modelAccess === "byok" || modelAccess === "subscription"
                ? modelAccess
                : modelAccess === null || modelAccess === "libraos"
                  ? "libraos"
                  : null,
            plan:
              modelAccess !== "subscription"
                ? null
                : nonEmpty(show.body?.codex_auth_file) !== null
                  ? "codex"
                  : "claude",
            ...(endpoint === null ? {} : { endpoint }),
            workerUsd: show.cloud?.worker_usd ?? null,
            inferenceUsd: show.cloud?.inference_usd ?? null,
            totalUsd: show.cloud?.total_usd ?? null,
            ...(costUrl === null ? {} : { costUrl }),
            ...(githubRefusal !== undefined
              ? { githubRefusal }
              : cloudNote === CLOUD_REASONS.repository
                ? { problem: "repository" as const }
                : {}),
            pullRequest: cloudPullRequest(show),
          },
        }),
  };
}

export function agentdApprovals(list: typeof AgentdApprovalListJson.Type): AgentdApproval[] {
  return list.map((approval) => ({
    id: approval.id,
    text: approval.text,
    requester: nonEmpty(approval.session),
    action: approval.action ?? null,
    handoff: nonEmpty(approval.handoff),
    project: nonEmpty(approval.project),
    ref: nonEmpty(approval.ref),
    requiredRole: nonEmpty(approval.required_role),
    created: nonEmpty(approval.created),
  }));
}

export function agentdInbox(list: typeof AgentdInboxListJson.Type): AgentdInboxItem[] {
  return list.map((item) => ({
    id: item.id,
    kind: item.kind,
    title: nonEmpty(item.title) ?? item.goal ?? "",
    requester: nonEmpty(item.claimer) ?? nonEmpty(item.from),
    handoff: nonEmpty(item.handoff),
    at: nonEmpty(item.at),
    read: item.read === true,
    resolved: item.resolved === true,
  }));
}

export function agentdPeople(list: typeof AgentdUserListJson.Type): AgentdPerson[] {
  return list.map((user) => ({ name: user.name, role: user.role, created: user.created ?? null }));
}

export function agentdHolders(who: typeof AgentdWhoJson.Type): AgentdHolder[] {
  return (who.holders ?? []).map((holder) => ({
    user: nonEmpty(holder.user),
    tool: nonEmpty(holder.tool),
    node: nonEmpty(holder.node),
    path: nonEmpty(holder.path),
    since: nonEmpty(holder.since),
  }));
}

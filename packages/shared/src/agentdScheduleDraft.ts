import * as Predicate from "effect/Predicate";

// LibraOS Engine's MCP `schedule_draft` (libraos/core#1999) adds a disabled schedule and answers
// with the draft and its next three due times. Each harness writes the tool's name its own way, as
// for `handoff_offer`. Only a person enables it, from the card this draft becomes.
const DRAFT_TOOL =
  /^(?:mcp__)?(?:agentd|libraos[-_](?:engine|core))(?:__?|\.|::|\/)schedule_draft$/i;
const NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const DIGEST = /^[0-9a-f]{6,64}$/;
const MAX_TEXT = 200;
const MAX_GOAL = 1_000;
const MAX_CHECK = 500;
const MAX_NEXT = 3;
const MAX_FIELD = 1_000;

const TOOLS_MORE_TOOL =
  /^(?:mcp__)?(?:agentd|libraos[-_](?:engine|core))(?:__?|\.|::|\/)tools_more$/i;

export function isAgentdScheduleDraftTool(toolName: string | null | undefined): boolean {
  if (typeof toolName !== "string") return false;
  const name = toolName.trim();
  return name === "schedule_draft" || DRAFT_TOOL.test(name);
}

/**
 * Whether this call ran `schedule_draft`: by its own name, or through Engine's `tools_more` with
 * `call: "schedule_draft"` in its input. A Code Mode script's output can't be tied to the call that
 * printed it, so it is never a draft; the person enables that one in Settings.
 */
export function isAgentdScheduleDraftCall(
  toolName: string | null | undefined,
  input: unknown,
): boolean {
  if (isAgentdScheduleDraftTool(toolName)) return true;
  return (
    isAgentdToolsMoreTool(toolName) && Predicate.isObject(input) && input.call === "schedule_draft"
  );
}

/** Engine's `tools_more`, through which an agent calls a tool its MCP does not list. */
export function isAgentdToolsMoreTool(toolName: string | null | undefined): boolean {
  if (typeof toolName !== "string") return false;
  const name = toolName.trim();
  return name === "tools_more" || TOOLS_MORE_TOOL.test(name);
}

/** The draft as the card shows it; whether it is still there, and enabled, is Engine's to say. */
export interface AgentdScheduleDraft {
  readonly name: string;
  readonly goal?: string;
  readonly project?: string;
  readonly worker?: string;
  readonly check?: string;
  readonly cron?: string;
  readonly timezone?: string;
  /** Its next due times, RFC 3339, at most three. */
  readonly next?: ReadonlyArray<string>;
  readonly where?: "local" | "cloud";
  readonly clock?: "local" | "cloud";
  readonly budget?: string;
  readonly maxSpend?: string;
  /**
   * The rest of the definition Enable approves (`precheck`, `accept`, …), each as Engine names it;
   * empty when there is none, absent when unknown.
   */
  readonly more?: ReadonlyArray<AgentdScheduleField>;
  /** What Engine's `schedule enable --digest` pins: the definition this card shows. */
  readonly digest?: string;
  /**
   * The card cannot show all it would enable, so it offers no Enable: a field too long to carry, or
   * one this client does not know or could not read.
   */
  readonly incomplete?: "too-long" | "unshown";
}

/** One field of a schedule's definition, under Engine's own name, as text to show. */
export interface AgentdScheduleField {
  readonly key: string;
  readonly value: string;
}

// Every field of Engine's ScheduleDef and engineSchedule (libraos/core#1999), as `schedule list
// --json` and `schedule_draft` print a definition. Enable
// approves the whole definition by its digest, so one not listed here is one the person can't see.
const STRING_FIELDS = new Set([
  "name",
  "cron",
  "timezone",
  "grace",
  "precheck",
  "precheck_timeout",
  "goal",
  "check",
  "check_timeout",
  "worker",
  "budget",
  "max_spend",
  "spend_window",
  "project",
  "stuck_after",
  "publish",
  "where",
  "repo",
  "owner",
  "rev",
]);
const LIST_FIELDS = new Set(["accept", "keep"]);
const FLAG_FIELDS = new Set(["no_check"]);

/** A field's value as text; null when it has none, undefined when unknown or malformed. */
function fieldText(key: string, value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (STRING_FIELDS.has(key)) {
    if (typeof value !== "string") return undefined;
    return value.trim() === "" ? null : value.trim();
  }
  if (LIST_FIELDS.has(key)) {
    if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string"))
      return undefined;
    const entries = value.map((entry) => entry.trim()).filter((entry) => entry !== "");
    // An entry's own further lines are indented, so two entries never read as one of two lines.
    return entries.length === 0
      ? null
      : entries.map((entry) => entry.replaceAll("\n", "\n  ")).join("\n");
  }
  if (FLAG_FIELDS.has(key)) {
    if (typeof value !== "boolean") return undefined;
    return value ? "true" : null;
  }
  if (value === "" || value === false || (Array.isArray(value) && value.length === 0)) return null;
  return undefined;
}

/**
 * The fields of Engine's definition with a value, but for those the caller lays out itself; and why
 * not all of it can be shown, if so. Enable is offered only when there is no such reason.
 */
export function readAgentdScheduleDefinition(
  definition: { readonly [key: string]: unknown },
  laidOut: ReadonlySet<string>,
): {
  readonly fields: ReadonlyArray<AgentdScheduleField>;
  readonly problem?: "too-long" | "unshown";
} {
  const fields: Array<AgentdScheduleField> = [];
  let unshown = false;
  let tooLongField = false;
  for (const [key, value] of Object.entries(definition)) {
    const text = fieldText(key, value);
    if (text === null) continue;
    if (text === undefined) unshown = true;
    else if (laidOut.has(key)) continue;
    else if (text.length > MAX_FIELD) tooLongField = true;
    else fields.push({ key, value: text });
  }
  const problem = unshown ? "unshown" : tooLongField ? "too-long" : undefined;
  return problem === undefined ? { fields } : { fields, problem };
}

/**
 * Whether a listed schedule may be enabled from LibraOS Next: off, its whole definition read (the
 * list's `definition` is null otherwise), and, kept by Engine, with the digest Enable pins (a file
 * one's digest is the server's own; an older server sends none). Server, web and mobile all decide
 * by this; else the person gets the terminal command.
 */
export function canEnableAgentdSchedule(schedule: {
  readonly enabled: boolean;
  readonly source: "file" | "engine";
  readonly digest: string | null;
  readonly definition: ReadonlyArray<AgentdScheduleField> | null;
}): boolean {
  return (
    !schedule.enabled &&
    schedule.definition !== null &&
    (schedule.source === "file" || schedule.digest !== null)
  );
}

/** What the draft card lays out itself; every other field shows under its own name. */
const CARD_FIELDS = new Set([
  "name",
  "goal",
  "project",
  "worker",
  "check",
  "cron",
  "timezone",
  "where",
  "budget",
  "max_spend",
  "no_check",
]);

function moreOf(value: unknown): {
  readonly fields?: ReadonlyArray<AgentdScheduleField>;
  readonly problem?: "too-long" | "unshown";
} {
  // A card compacted before it carried the rest of the definition can't say what Enable approves.
  if (!Array.isArray(value)) return { problem: "unshown" };
  const fields: Array<AgentdScheduleField> = [];
  for (const entry of value) {
    if (
      !Predicate.isObject(entry) ||
      typeof entry.key !== "string" ||
      CARD_FIELDS.has(entry.key) ||
      !(STRING_FIELDS.has(entry.key) || LIST_FIELDS.has(entry.key) || FLAG_FIELDS.has(entry.key)) ||
      typeof entry.value !== "string" ||
      entry.value.trim() === ""
    )
      return { problem: "unshown" };
    if (entry.value.length > MAX_FIELD) return { problem: "too-long" };
    fields.push({ key: entry.key, value: entry.value });
  }
  return { fields };
}

const bounded = (value: unknown, max = MAX_TEXT): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" || trimmed.length > max ? undefined : trimmed;
};

const tooLong = (value: unknown, max = MAX_TEXT): boolean =>
  typeof value === "string" && value.trim().length > max;

const placeOf = (value: unknown): "local" | "cloud" | undefined =>
  value === "local" || value === "cloud" ? value : undefined;

function nextOf(value: unknown): ReadonlyArray<string> | undefined {
  if (!Array.isArray(value)) return undefined;
  const times = value
    .slice(0, MAX_NEXT)
    .map((entry) => bounded(entry, 64))
    .filter((entry): entry is string => entry !== undefined && !Number.isNaN(Date.parse(entry)));
  return times.length === 0 ? undefined : times;
}

/** Engine's draft answer, or the card fields a compacted tool output already carries. */
export function readAgentdScheduleDraft(data: unknown): AgentdScheduleDraft | undefined {
  if (!Predicate.isObject(data)) return undefined;
  if (Predicate.isObject(data.agentdScheduleDraft)) {
    const compact = data.agentdScheduleDraft;
    const more = moreOf(compact.more);
    return draftOf(compact, {
      next: compact.next,
      check: compact.check,
      maxSpend: compact.maxSpend,
      more: more.fields,
      problem:
        compact.incomplete === "unshown" || more.problem === "unshown"
          ? "unshown"
          : compact.incomplete !== undefined || more.problem === "too-long"
            ? "too-long"
            : undefined,
    });
  }
  const nested = [data.draft, data.schedule, data.definition].find(Predicate.isObject);
  const source: { readonly [key: string]: unknown } = { ...data, ...nested };
  // Without its definition the card can't tell what else Enable would approve. A local draft's
  // checkout is Engine's `dir`, beside the definition.
  const definition = Predicate.isObject(data.definition)
    ? readAgentdScheduleDefinition(
        { ...data.definition, repo: data.definition.repo ?? data.dir },
        CARD_FIELDS,
      )
    : ({ fields: [], problem: "unshown" } as const);
  return draftOf(source, {
    next: data.next_due ?? data.next_due_times ?? source.next,
    check: source.check,
    maxSpend: source.max_spend,
    more: definition.fields,
    problem: definition.problem,
  });
}

function draftOf(
  source: { readonly [key: string]: unknown },
  read: {
    readonly next: unknown;
    readonly check: unknown;
    readonly maxSpend: unknown;
    readonly more: ReadonlyArray<AgentdScheduleField> | undefined;
    readonly problem: "too-long" | "unshown" | undefined;
  },
): AgentdScheduleDraft | undefined {
  const name = bounded(source.name, 40);
  if (name === undefined || !NAME.test(name)) return undefined;
  const tooLongField =
    read.problem === "too-long" ||
    tooLong(source.goal, MAX_GOAL) ||
    tooLong(source.project) ||
    tooLong(source.worker) ||
    tooLong(read.check, MAX_CHECK) ||
    tooLong(source.cron, 100) ||
    tooLong(source.timezone, 64) ||
    tooLong(source.budget, 32) ||
    tooLong(read.maxSpend, 32);
  const shown = {
    goal: bounded(source.goal, MAX_GOAL),
    project: bounded(source.project),
    worker: bounded(source.worker),
    check: bounded(read.check, MAX_CHECK),
    cron: bounded(source.cron, 100),
    timezone: bounded(source.timezone, 64),
    where: placeOf(source.where),
    clock: placeOf(source.clock),
    budget: bounded(source.budget, 32),
    maxSpend: bounded(read.maxSpend, 32),
  };
  // A field dropped for its shape would leave the digest approving what the card never showed.
  const unreadable =
    read.problem === "unshown" ||
    [source.goal, source.project, source.worker, read.check, source.cron, source.timezone]
      .concat([source.budget, read.maxSpend])
      .some((value) => value !== undefined && value !== null && typeof value !== "string") ||
    [source.where, source.clock].some(
      (value) =>
        value !== undefined && value !== null && value !== "" && placeOf(value) === undefined,
    );
  const incomplete = unreadable ? "unshown" : tooLongField ? "too-long" : undefined;
  const fields: Partial<Record<keyof AgentdScheduleDraft, unknown>> = {
    ...shown,
    next: nextOf(read.next),
    more: read.more,
    digest:
      incomplete === undefined && typeof source.digest === "string" && DIGEST.test(source.digest)
        ? source.digest
        : undefined,
    incomplete,
  };
  return Object.fromEntries([
    ["name", name],
    ...Object.entries(fields).filter(([, value]) => value !== undefined),
  ]) as unknown as AgentdScheduleDraft;
}

/** A field as compared: trimmed, and empty as if it were not there. */
const comparable = (value: string | null | undefined): string => value?.trim() ?? "";

/**
 * Whether the card shows just what Engine keeps under its digest. The card's text came through the
 * agent's tool output, so a digest alone does not prove that it is the definition Enable approves:
 * every field is compared with Engine's own list, and a difference offers no action.
 */
export function agentdScheduleDraftMatches(
  draft: AgentdScheduleDraft,
  listed: {
    readonly digest: string | null;
    readonly goal: string | null;
    readonly cron: string | null;
    readonly timezone: string | null;
    readonly where: "local" | "cloud";
    readonly definition: ReadonlyArray<AgentdScheduleField> | null;
  },
): boolean {
  if (draft.digest === undefined || draft.incomplete !== undefined) return false;
  if (listed.digest !== draft.digest || listed.definition === null) return false;
  const shown = new Map<string, string>([
    ["goal", comparable(draft.goal)],
    ["cron", comparable(draft.cron)],
    ["timezone", comparable(draft.timezone)],
    ["where", draft.where ?? "local"],
    ["project", comparable(draft.project)],
    ["worker", comparable(draft.worker)],
    ["check", comparable(draft.check)],
    ["budget", comparable(draft.budget)],
    ["max_spend", comparable(draft.maxSpend)],
  ]);
  for (const field of draft.more ?? []) shown.set(field.key, comparable(field.value));
  const kept = new Map<string, string>([
    ["goal", comparable(listed.goal)],
    ["cron", comparable(listed.cron)],
    ["timezone", comparable(listed.timezone)],
    ["where", listed.where],
  ]);
  for (const field of listed.definition) kept.set(field.key, comparable(field.value));
  // The card says "no check" from the check it lacks, so a flag beside a check it shows differs.
  if (!shown.get("check")) shown.set("no_check", kept.get("no_check") ?? "");
  return [...new Set([...shown.keys(), ...kept.keys()])].every(
    (key) => (shown.get(key) ?? "") === (kept.get(key) ?? ""),
  );
}

const ENABLE_COMMAND = /\bschedule enable \S+ .*--digest [0-9a-f]{6,64}\b/;

/**
 * Engine's answer to `schedule_draft`, told apart from other answers a wrapper tool carries: a
 * schedule list or another server's result can hold a name, a cron and due times, but only the
 * draft answer (scheduleDraftView, libraos/core#1999) carries its definition and the command that
 * enables that very digest.
 */
export function isAgentdScheduleDraftAnswer(data: { readonly [key: string]: unknown }): boolean {
  const definition = data.definition;
  return (
    Predicate.isObject(definition) &&
    typeof definition.cron === "string" &&
    typeof data.name === "string" &&
    NAME.test(data.name) &&
    definition.name === data.name &&
    (Array.isArray(data.next_due) || Array.isArray(data.next_due_times)) &&
    typeof data.enable === "string" &&
    ENABLE_COMMAND.test(data.enable) &&
    data.enable.includes(` ${data.name} `)
  );
}

export function agentdScheduleDraftsEqual(a: AgentdScheduleDraft, b: AgentdScheduleDraft): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

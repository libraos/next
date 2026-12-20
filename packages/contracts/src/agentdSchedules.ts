import * as Schema from "effect/Schema";

import { AgentdHandoffId } from "./agentd.ts";

// Automations: LibraOS Engine's schedules, from a repository's `.agentd/tasks.toml` or kept by
// Engine itself. Engine is the record; the app reads `schedule list` each time and keeps no copy.

/** Engine's rule for a schedule's name; it reaches Engine's command line only after this check. */
export const AgentdScheduleName = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,39}$/),
);
export type AgentdScheduleName = typeof AgentdScheduleName.Type;

/**
 * A definition's short digest: Engine's, whose `enable --digest` enables only the one the person
 * read, or for a task file's schedule the server's own, checked by the server alone.
 */
export const AgentdScheduleDigest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{6,64}$/));

/** One field of a schedule's definition, under Engine's own name (`precheck`, `accept`, …). */
export const AgentdScheduleField = Schema.Struct({ key: Schema.String, value: Schema.String });
export type AgentdScheduleField = typeof AgentdScheduleField.Type;

export const AgentdScheduleRun = Schema.Struct({
  handoff: Schema.NullOr(AgentdHandoffId),
  /** The run's task state, or why it was skipped (`skipped_missed`, …), in Engine's words. */
  state: Schema.NullOr(Schema.String),
  /** RFC 3339. */
  at: Schema.NullOr(Schema.String),
});
export type AgentdScheduleRun = typeof AgentdScheduleRun.Type;

export const AgentdScheduleSource = Schema.Literals(["file", "engine"]);

export const AgentdSchedule = Schema.Struct({
  name: AgentdScheduleName,
  /** `file`: a `[schedules.NAME]` table, edited in the repository; `engine`: kept by Engine. */
  source: AgentdScheduleSource,
  where: Schema.Literals(["local", "cloud"]),
  /** Engine's word: `enabled`, `disabled`, `paused_by_budget`, … */
  state: Schema.String,
  enabled: Schema.Boolean,
  cron: Schema.NullOr(Schema.String),
  timezone: Schema.NullOr(Schema.String),
  /** RFC 3339. */
  nextDue: Schema.NullOr(Schema.String),
  lastRun: Schema.NullOr(AgentdScheduleRun),
  /** `cloud` once the Job API starts its runs; until then this computer starts each one. */
  clock: Schema.Literals(["local", "cloud"]),
  owner: Schema.NullOr(Schema.String),
  goal: Schema.NullOr(Schema.String),
  /** A file schedule's checkout, which Engine's commands on it name. */
  repo: Schema.NullOr(Schema.String),
  /** Why its runs are skipped, in Engine's words. */
  problem: Schema.NullOr(Schema.String),
  /**
   * The definition as listed: Engine's for its own schedule, this server's for a file one read
   * whole; null from an Engine without digests or a file definition not read whole.
   */
  digest: Schema.NullOr(AgentdScheduleDigest),
  /**
   * The rest of what Enable approves, beyond the fields above; null when Engine listed no
   * definition or one this app can't show all of, so an Engine schedule offers no Enable.
   */
  definition: Schema.NullOr(Schema.Array(AgentdScheduleField)),
});
export type AgentdSchedule = typeof AgentdSchedule.Type;

export const AgentdSchedules = Schema.Union([
  Schema.Struct({
    state: Schema.Literal("listed"),
    schedules: Schema.Array(AgentdSchedule),
    /** Engine has `schedule add`, which an agent's `schedule_draft` needs. */
    canDraft: Schema.Boolean,
  }),
  /** An Engine without `schedule list`. */
  Schema.Struct({ state: Schema.Literal("engine-too-old") }),
  Schema.Struct({ state: Schema.Literal("failed"), message: Schema.String }),
  /** A LibraOS Next server older than Automations; the client says so, no server sends it. */
  Schema.Struct({ state: Schema.Literal("unsupported") }),
]);
export type AgentdSchedules = typeof AgentdSchedules.Type;

/** Each one a person's click; Engine refuses enable and run to an agent session. */
export const AgentdScheduleAction = Schema.Literals(["enable", "disable", "run", "remove"]);
export type AgentdScheduleAction = typeof AgentdScheduleAction.Type;

export const AgentdScheduleActionInput = Schema.Struct({
  name: AgentdScheduleName,
  action: AgentdScheduleAction,
  /** A file schedule's checkout, as the list gave it; an Engine schedule has none. */
  repo: Schema.optionalKey(Schema.String),
  /** Which schedule, when a task file and Engine both have the name. */
  source: Schema.optionalKey(AgentdScheduleSource),
  /** With enable or remove: the definition the person read; nothing is done if it changed since. */
  digest: Schema.optionalKey(AgentdScheduleDigest),
});
export type AgentdScheduleActionInput = typeof AgentdScheduleActionInput.Type;

export const AgentdScheduleActionResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("done"),
    nextDue: Schema.NullOr(Schema.String),
  }),
  /** The digest sent is not Engine's any more: nothing changed; the client lists it again. */
  Schema.Struct({ kind: Schema.Literal("stale"), message: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("error"), message: Schema.String }),
]);
export type AgentdScheduleActionResult = typeof AgentdScheduleActionResult.Type;

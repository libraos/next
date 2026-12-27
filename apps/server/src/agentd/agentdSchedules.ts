// oxlint-disable-next-line effecttsgo/node-builtin-import -- A sync digest keeps reading a list a plain function.
import * as NodeCrypto from "node:crypto";

import { AgentdHandoffId, type AgentdError } from "@t3tools/contracts/agentd";
import {
  AgentdScheduleDigest,
  AgentdScheduleName,
  type AgentdSchedule,
  type AgentdScheduleActionInput,
  type AgentdScheduleActionResult,
  type AgentdScheduleRun,
  type AgentdSchedules,
} from "@t3tools/contracts/agentdSchedules";
import {
  canEnableAgentdSchedule,
  readAgentdScheduleDefinition,
} from "@t3tools/shared/agentdScheduleDraft";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { ProcessRunner } from "../processRunner.ts";
import { agentdArgs, AgentdArgumentError } from "./agentdCommands.ts";
import { record, text, UNSUPPORTED, type Output } from "./agentdWorkspaces.ts";

// Automations are Engine's schedules: read with `schedule list` each time, acted on with
// `schedule enable|disable|run|remove`. Nothing about them is kept here.

const isName = Schema.is(AgentdScheduleName);
const isHandoff = Schema.is(AgentdHandoffId);
const isArgumentError = Schema.is(AgentdArgumentError);
const isDigest = Schema.is(AgentdScheduleDigest);

// `schedule --help` names `add` once Engine keeps schedules an agent can draft (libraos/core#1999).
const REJECTS_SOURCE = /\bflag provided but not defined:\s*-{1,2}source\b/i;

// Engine's words for a digest that no longer matches (`conflict: … is now D1, not D2`).
const STALE = /\bconflict:.*\bnot [0-9a-f]{6,64}\b|\bchanged since it was read\b/i;

const HAS_ADD = /\|\s*add\b|^\s*(?:usage:\s*\S+\s+schedule\s+)?add\b|\bschedule add\b/m;

export const scheduleCanDraft = (help: Output): boolean =>
  HAS_ADD.test(help.stdout) || HAS_ADD.test(help.stderr);

/** The whole of stdout as one JSON value, or else its last line that is JSON. */
function answerOf(stdout: string): unknown {
  try {
    return JSON.parse(stdout);
  } catch {
    for (const line of stdout.split("\n").toReversed()) {
      if (!/^\s*[[{]/.test(line)) continue;
      try {
        return JSON.parse(line);
      } catch {
        continue;
      }
    }
    return null;
  }
}

const stamp = (value: unknown): string | null => {
  const at = text(value);
  return at !== null && !Number.isNaN(Date.parse(at)) ? at : null;
};

function lastRunOf(raw: Record<string, unknown>): AgentdScheduleRun | null {
  // Today's list gives the latest runs, newest first; the new one gives `last_run`.
  const last =
    record(raw.last_run) ?? (Array.isArray(raw.runs) ? record(raw.runs[0]) : null) ?? null;
  if (last === null) return null;
  const handoff = typeof last.handoff === "string" && isHandoff(last.handoff) ? last.handoff : null;
  return {
    handoff,
    state: text(last.state) ?? text(last.handoff_state) ?? text(last.status),
    at: stamp(last.at) ?? stamp(last.scheduled_for) ?? stamp(last.created),
  };
}

// What a row lays out itself; each other field of the definition shows under its own name.
const ROW_FIELDS = new Set(["name", "goal", "cron", "timezone", "where"]);
// As much of a goal as a row or a draft card shows; Enable never approves more than was shown.
const MAX_GOAL = 1_000;

// Engine pins no file schedule's definition, so this server pins what its row shows; never sent on.
const fileDigest = (shown: ReadonlyArray<unknown>): string =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(shown)).digest("hex");

export function scheduleOf(value: unknown): AgentdSchedule | null {
  const raw = record(value);
  if (raw === null) return null;
  const definition = record(raw.definition) ?? {};
  const name = raw.name ?? definition.name;
  if (typeof name !== "string" || !isName(name)) return null;
  const source = raw.source === "engine" ? "engine" : "file";
  const where = (raw.where ?? definition.where) === "cloud" ? "cloud" : "local";
  const enabled = typeof raw.enabled === "boolean" ? raw.enabled : raw.state === "enabled";
  const repo = text(raw.repo) ?? text(raw.dir);
  const listed = record(raw.definition);
  // An Engine schedule's checkout is part of what it runs; a file schedule's row names its own.
  const read =
    listed === null
      ? null
      : readAgentdScheduleDefinition(
          source === "engine" ? { ...listed, repo: raw.dir ?? listed.repo ?? null } : listed,
          ROW_FIELDS,
        );
  const fullGoal = [definition.goal, raw.goal].find((goal) => typeof goal === "string") ?? "";
  const goal = (fullGoal as string).trim();
  const whole =
    goal.length <= MAX_GOAL &&
    [raw.where, definition.where].every((place) =>
      [undefined, null, "", "local", "cloud"].includes(place as string | null | undefined),
    );
  const problem = text(raw.problem);
  // Off, a file schedule with a problem is listed as it was last enabled; Enable would take the
  // file as it is now, which the list does not give.
  const outdated = source === "file" && !enabled && problem !== null;
  const shown =
    read === null || read.problem !== undefined || !whole || outdated ? null : read.fields;
  const cron = text(raw.cron) ?? text(definition.cron);
  const timezone = text(raw.timezone) ?? text(definition.timezone);
  return {
    name,
    source,
    where,
    state: text(raw.state) ?? (enabled ? "enabled" : "disabled"),
    enabled,
    cron,
    timezone,
    nextDue: stamp(raw.next_due) ?? stamp(raw.next_run),
    lastRun: lastRunOf(raw),
    clock: raw.clock === "cloud" ? "cloud" : "local",
    owner: text(raw.owner) ?? text(raw.enabled_by),
    goal: goal === "" ? null : goal.slice(0, MAX_GOAL),
    repo: source === "file" ? repo : null,
    problem,
    digest:
      source === "file"
        ? shown === null
          ? null
          : fileDigest([name, goal, cron, timezone, where, repo, shown])
        : typeof raw.digest === "string" && isDigest(raw.digest)
          ? raw.digest
          : null,
    definition: shown,
  };
}

const LIST_FAILED = "LibraOS Engine couldn’t list your automations.";

export function schedulesOf(list: Output, help: Output): AgentdSchedules {
  if (list.code !== 0 && UNSUPPORTED.test(list.stderr)) return { state: "engine-too-old" };
  const answer = answerOf(list.stdout);
  const rows = Array.isArray(answer) ? answer : record(answer)?.schedules;
  if (list.code !== 0 || !Array.isArray(rows)) {
    const said = text(record(record(answer)?.error)?.message) ?? lastLine(list.stderr);
    return { state: "failed", message: said ?? LIST_FAILED };
  }
  return {
    state: "listed",
    schedules: rows.map(scheduleOf).filter((schedule) => schedule !== null),
    canDraft: scheduleCanDraft(help),
  };
}

function lastLine(output: string): string | null {
  const line = output
    .split("\n")
    .map((part) => part.replace(/^error:\s*/i, "").trim())
    .filter((part) => part !== "" && !part.startsWith("usage:"))
    .at(0);
  return line === undefined ? null : line.slice(0, 500);
}

const ACTION_FAILED = "LibraOS Engine didn’t finish the command.";

// Engine refuses enable, disable and run when this server runs inside an agent's session or worker
// (`schedule.enable is a person's: an agent session or worker cannot do it, …`).
const PERSON_ONLY = /\bis a person's\b/i;
const PERSON_ONLY_REFUSED =
  "Nothing was changed. LibraOS Engine lets only a person turn automations on or off or run them, and this LibraOS Next server was started by an agent. Do it in LibraOS Next started by you, or at your own terminal.";

// Engine's other refusals of enable, disable, run and remove (internal/agentd/schedule_engine.go),
// in the words a person reads; the raw text goes to the server log.
const PLAIN_REFUSALS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /\bhas a run still open\b/i,
    "Nothing was changed: this automation has a run still going. Wait for it to finish or stop its task, then try again.",
  ],
  [/\bis enabled already\b/i, "This automation is on already. Reload to see it as it is now."],
  [
    /\bis not enabled\b|\bno (?:Engine )?schedule \S+ (?:is|has been) enabled\b/i,
    "This automation is off, so it can’t run now. Enable it first.",
  ],
  [
    /\bno Engine schedule\b|\bno schedule\b/i,
    "LibraOS Engine no longer has this automation. It may have been deleted elsewhere; reload the list.",
  ],
  [
    /\bonly an owner may\b/i,
    "Nothing was changed: only an owner of this project can turn its automations on or off.",
  ],
  [
    /\bcron "[^"]*" never fires\b/i,
    "Nothing was enabled: this automation’s schedule never comes round. Ask the agent to change when it runs.",
  ],
  [
    /\bhas no commit to enable\b/i,
    "Nothing was enabled: its checkout has no commit yet. Commit, then try again.",
  ],
  [
    /\bcommitted at HEAD has no \[schedules\./i,
    "Nothing was enabled: the committed .agentd/tasks.toml doesn’t have this automation. Commit the file, then try again.",
  ],
  [
    /\btime zone "[^"]*" cannot be loaded\b/i,
    "Nothing was enabled: this computer doesn’t know the automation’s time zone. Ask the agent to use another one.",
  ],
];

/** Engine's own words for why a command failed, as it said them. */
function scheduleRefusalText(output: Output): string | null {
  if (output.code === 0) return null;
  return (
    text(record(record(answerOf(output.stdout))?.error)?.message) ??
    lastLine(output.stderr) ??
    lastLine(output.stdout)
  );
}

export function scheduleActionOf(output: Output): AgentdScheduleActionResult {
  const answer = record(answerOf(output.stdout));
  if (output.code !== 0) {
    if (UNSUPPORTED.test(output.stderr) || UNSUPPORTED.test(output.stdout))
      return {
        kind: "error",
        message: "This LibraOS Engine can’t do that to an automation. Update LibraOS Engine.",
      };
    const message = scheduleRefusalText(output) ?? ACTION_FAILED;
    // Engine's refusal of a digest that is not its definition's any more: nothing was changed.
    if (STALE.test(message)) return { kind: "stale", message };
    if (PERSON_ONLY.test(message)) return { kind: "error", message: PERSON_ONLY_REFUSED };
    const plain = PLAIN_REFUSALS.find(([said]) => said.test(message))?.[1];
    return { kind: "error", message: plain ?? message };
  }
  return { kind: "done", nextDue: stamp(answer?.next_due) ?? stamp(answer?.next_run) };
}

/** The listed schedule an action names. */
const listedFor = (
  listed: Extract<AgentdSchedules, { state: "listed" }>,
  input: AgentdScheduleActionInput,
): AgentdSchedule | undefined =>
  listed.schedules.find(
    (candidate) =>
      candidate.name === input.name &&
      (input.source === "file" || input.repo !== undefined
        ? candidate.source === "file" && (input.repo === undefined || candidate.repo === input.repo)
        : candidate.source === "engine"),
  );

/**
 * Why a schedule may not be enabled at this digest: it changed since the person read it, or its
 * definition has a field the shared reader can't show. Engine checks an Engine schedule's again.
 */
function enableRefusal(
  listed: AgentdSchedules,
  input: AgentdScheduleActionInput,
): AgentdScheduleActionResult | null {
  const name = input.name;
  const stale = {
    kind: "stale",
    message: `Automation ${name} changed since you read it.`,
  } as const;
  if (listed.state !== "listed")
    return {
      kind: "error",
      message:
        listed.state === "failed"
          ? `Nothing was enabled: ${listed.message}`
          : "Nothing was enabled: this LibraOS Engine can’t list its automations. Update LibraOS Engine.",
    };
  const schedule = listedFor(listed, input);
  if (schedule === undefined || schedule.digest !== (input.digest ?? null)) return stale;
  // Enabling a file schedule again would take its file as it is now, so one already on is left.
  if (schedule.enabled) return schedule.source === "file" ? stale : null;
  if (!canEnableAgentdSchedule(schedule))
    return {
      kind: "error",
      message: `Part of automation ${name} can’t be shown here, so it can’t be enabled here.`,
    };
  return null;
}

export const makeSchedules = ({
  binary,
  runProcess,
}: {
  readonly binary: Effect.Effect<string, AgentdError>;
  readonly runProcess: ProcessRunner["Service"]["run"];
}) => {
  const engine = Effect.fn("AgentdSchedules.engine")(function* (
    args: ReadonlyArray<string>,
    timeout: Duration.Input,
  ) {
    const command = yield* binary;
    return yield* runProcess({ command, args, timeout, maxOutputBytes: 1024 * 1024 }).pipe(
      Effect.orElseSucceed((): Output => ({ stdout: "", stderr: "", code: null })),
    );
  });
  const list = Effect.fn("AgentdSchedules.list")(function* () {
    const [listed, help] = yield* Effect.all(
      [
        engine(agentdArgs.schedules(), "30 seconds"),
        engine(agentdArgs.scheduleHelp(), "15 seconds"),
      ],
      { concurrency: "unbounded" },
    );
    // An Engine before `schedule list --json` prints the same JSON without the flag.
    const read =
      listed.code !== 0 && UNSUPPORTED.test(listed.stderr)
        ? yield* engine(agentdArgs.schedulesBare(), "30 seconds")
        : listed;
    return schedulesOf(read, help);
  });
  const send = Effect.fn("AgentdSchedules.send")(function* (
    input: AgentdScheduleActionInput,
    action: AgentdScheduleActionInput["action"],
  ) {
    const argvOf = (which: Parameters<typeof agentdArgs.scheduleAction>[2]) => {
      try {
        return agentdArgs.scheduleAction(action, input.name, which);
      } catch (error) {
        if (isArgumentError(error)) return error;
        throw error;
      }
    };
    const fromFile = input.source === "file" || input.repo !== undefined;
    // A file schedule's digest is this server's own: Engine knows none for it.
    const argv = argvOf(fromFile ? { repo: input.repo, source: input.source } : input);
    if (isArgumentError(argv))
      return { kind: "error", message: argv.message } satisfies AgentdScheduleActionResult;
    const output = yield* engine(argv, "1 minute");
    // An Engine without Engine-kept schedules has only file ones and knows no --source. Only a
    // file schedule is retried unscoped: an Engine one could hit a same-named file.
    const older =
      output.code !== 0 && REJECTS_SOURCE.test(output.stderr) && input.source === "file";
    const plain = older ? argvOf({ repo: input.repo }) : null;
    const answer =
      plain === null || isArgumentError(plain) ? output : yield* engine(plain, "1 minute");
    const said = scheduleRefusalText(answer);
    if (said !== null)
      yield* Effect.logWarning("LibraOS Engine refused a schedule action", {
        name: input.name,
        action,
        said,
      });
    return scheduleActionOf(answer);
  });
  /**
   * Engine reads the file itself, after it was checked here, so its list is read back: it gives what
   * was enabled, and anything else than the person read is turned off again. A lost answer or a
   * client that left does not skip that.
   */
  const enableFile = Effect.fn("AgentdSchedules.enableFile")(function* (
    input: AgentdScheduleActionInput,
  ) {
    const result = yield* send(input, "enable");
    const first = yield* list();
    const after = first.state === "listed" ? first : yield* list();
    if (after.state === "listed") {
      const row = listedFor(after, input);
      if (result.kind !== "done" && !row?.enabled) return result;
      if (row !== undefined && row.digest === input.digest)
        return result.kind === "done"
          ? result
          : ({ kind: "done", nextDue: row.nextDue } satisfies AgentdScheduleActionResult);
    }
    const off = yield* send(input, "disable");
    if (off.kind !== "done")
      return {
        kind: "error",
        message: `Automation ${input.name} may be on with a definition you haven’t read. Disable it: turning it off again failed: ${off.message}`,
      } satisfies AgentdScheduleActionResult;
    if (after.state !== "listed")
      return {
        kind: "error",
        message: `LibraOS Engine didn’t say what it enabled, so automation ${input.name} was turned off again. Try again.`,
      } satisfies AgentdScheduleActionResult;
    return {
      kind: "stale",
      message: `Automation ${input.name} changed since you read it.`,
    } satisfies AgentdScheduleActionResult;
  }, Effect.uninterruptible);
  return {
    list,
    /** A person's click only: no agent or MCP tool reaches this. */
    act: Effect.fn("AgentdSchedules.act")(function* (input: AgentdScheduleActionInput) {
      if (input.action === "remove" && (input.source === "file" || input.repo !== undefined))
        return {
          kind: "error",
          message: "A schedule from .agentd/tasks.toml is removed by editing that file.",
        } satisfies AgentdScheduleActionResult;
      const fromFile = input.source === "file" || input.repo !== undefined;
      // Enable and remove act only on the definition the person confirmed.
      if ((input.action === "enable" || input.action === "remove") && !fromFile)
        if (input.digest === undefined)
          return {
            kind: "error",
            message: "LibraOS Engine didn’t say which version of this automation it keeps.",
          } satisfies AgentdScheduleActionResult;
      if (input.action === "enable") {
        const refusal = enableRefusal(yield* list(), input);
        if (refusal !== null) return refusal;
      }
      if (input.action === "enable" && fromFile) return yield* enableFile(input);
      return yield* send(input, input.action);
    }),
  };
};

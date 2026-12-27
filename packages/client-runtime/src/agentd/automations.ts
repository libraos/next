// oxlint-disable effecttsgo/global-date -- Formats Engine's times for display in React, outside an Effect runtime.
import { mSource, msg, part as gtPart, plural } from "gt-i18n";
import type { M } from "gt-i18n";
import type {
  AgentdSchedule,
  AgentdScheduleAction,
  AgentdScheduleActionInput,
} from "@t3tools/contracts/agentdSchedules";

// Words for LibraOS Engine's automations (its schedules), shared by web and mobile so both say the
// same. Times are formatted in the host's locale and time zone, as the rest of the app does.

export type CronShape =
  | ({ readonly kind: "every-minutes"; readonly every: number } & InMonths)
  | ({ readonly kind: "every-hours"; readonly every: number; readonly minute: number } & InMonths)
  | ({ readonly kind: "daily"; readonly hour: number; readonly minute: number } & InMonths)
  | ({ readonly kind: "weekdays"; readonly hour: number; readonly minute: number } & InMonths)
  | ({
      readonly kind: "weekly";
      readonly days: ReadonlyArray<number>;
      readonly hour: number;
      readonly minute: number;
    } & InMonths)
  | ({
      readonly kind: "monthly";
      readonly day: number;
      readonly hour: number;
      readonly minute: number;
    } & InMonths);

/** Months 1-12 a schedule is kept to; absent when it runs in every month. */
interface InMonths {
  readonly months?: ReadonlyArray<number>;
}

const NUMBER = /^\d{1,2}$/;
const STEP = /^\*\/(\d{1,2})$/;

/** A `*\/n` step that fires every n units; one that resets unevenly (17 in 60) is not an interval. */
function evenStep(field: string, cycle: number): number | null {
  const step = STEP.exec(field);
  if (step === null) return null;
  const every = Number(step[1]);
  return every >= 1 && every < cycle && cycle % every === 0 ? every : null;
}
const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTH_NAMES = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];

function monthOf(token: string): number | null {
  const named = MONTH_NAMES.indexOf(token.toLowerCase());
  if (named !== -1) return named + 1;
  if (!NUMBER.test(token)) return null;
  const month = Number(token);
  return month >= 1 && month <= 12 ? month : null;
}

/** A plain month list or range; a step or a wrapping range is left as written. */
function monthsOf(field: string): ReadonlyArray<number> | null {
  const months = new Set<number>();
  for (const piece of field.split(",")) {
    const [from, to, extra] = piece.split("-");
    const start = from === undefined ? null : monthOf(from);
    const end = to === undefined ? start : monthOf(to);
    if (extra !== undefined || start === null || end === null || end < start) return null;
    for (let month = start; month <= end; month++) months.add(month);
  }
  return [...months].sort((a, b) => a - b);
}

// 0 and 7 are both Sunday; kept apart until a range is expanded, so 0-7 is every day.
function dayOf(token: string): number | null {
  const named = DAY_NAMES.indexOf(token.toLowerCase());
  if (named !== -1) return named;
  if (!/^\d$/.test(token)) return null;
  const day = Number(token);
  return day <= 7 ? day : null;
}

function daysOf(field: string): ReadonlyArray<number> | null {
  const days = new Set<number>();
  for (const piece of field.split(",")) {
    const [from, to, extra] = piece.split("-");
    const start = from === undefined ? null : dayOf(from);
    const end = to === undefined ? start : dayOf(to);
    if (extra !== undefined || start === null || end === null) return null;
    const last = end < start ? end + 7 : end;
    for (let day = start; day <= last; day++) days.add(day % 7);
  }
  return [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
}

/** The shapes a person writes most; anything else is shown as the cron line itself. */
export function cronShape(cron: string): CronShape | null {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [min = "", hour = "", dom = "", mon = "", dow = ""] = fields;
  if (mon === "*") return dayShape(min, hour, dom, dow);
  const months = monthsOf(mon);
  if (months === null) return null;
  const shape = dayShape(min, hour, dom, dow);
  if (shape === null || months.length === 12) return shape;
  return { ...shape, months };
}

function dayShape(min: string, hour: string, dom: string, dow: string): CronShape | null {
  const everyDay = dom === "*" && dow === "*";
  if (everyDay && hour === "*") {
    if (min === "*") return { kind: "every-minutes", every: 1 };
    if (STEP.test(min)) {
      const every = evenStep(min, 60);
      return every === null ? null : { kind: "every-minutes", every };
    }
    if (NUMBER.test(min) && Number(min) <= 59)
      return { kind: "every-hours", every: 1, minute: Number(min) };
    return null;
  }
  if (!NUMBER.test(min) || Number(min) > 59) return null;
  const minute = Number(min);
  if (everyDay && STEP.test(hour)) {
    const every = evenStep(hour, 24);
    return every === null ? null : { kind: "every-hours", every, minute };
  }
  if (!NUMBER.test(hour) || Number(hour) > 23) return null;
  const at = { hour: Number(hour), minute };
  if (everyDay) return { kind: "daily", ...at };
  if (dom === "*") {
    const days = daysOf(dow);
    if (days === null) return null;
    if (days.length === 7) return { kind: "daily", ...at };
    if (days.join() === "1,2,3,4,5") return { kind: "weekdays", ...at };
    return { kind: "weekly", days, ...at };
  }
  if (dow === "*" && NUMBER.test(dom) && Number(dom) >= 1 && Number(dom) <= 31)
    return { kind: "monthly", day: Number(dom), ...at };
  return null;
}

function timeOfDay(hour: number, minute: number, locale: string | undefined): string {
  return new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2000, 0, 1, hour, minute)));
}

function dayNames(days: ReadonlyArray<number>, locale: string | undefined): string {
  const name = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" });
  // 1 January 2023 was a Sunday.
  const names = days.map((day) => name.format(new Date(Date.UTC(2023, 0, 1 + day))));
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(names);
}

/** An interval's words; exported so a locale's plural forms can be checked for any count. */
export function intervalMessage(
  shape: Extract<CronShape, { kind: "every-minutes" | "every-hours" }>,
  locale?: string,
) {
  if (shape.months !== undefined) return intervalInMonthsMessage(shape, shape.months, locale);
  if (shape.kind === "every-minutes")
    return msg`${plural(
      { count: shape.every },
      { one: "Every minute", other: gtPart`Every ${{ count: shape.every }} minutes` },
    )}`;
  return msg`${plural(
    { count: shape.every },
    {
      one: gtPart`Every hour at minute ${{ minute: shape.minute }}`,
      other: gtPart`Every ${{ count: shape.every }} hours at minute ${{ minute: shape.minute }}`,
    },
  )}`;
}

function intervalInMonthsMessage(
  shape: Extract<CronShape, { kind: "every-minutes" | "every-hours" }>,
  monthList: ReadonlyArray<number>,
  locale: string | undefined,
) {
  const months = monthNames(monthList, locale);
  if (shape.kind === "every-minutes")
    return msg`${plural(
      { count: shape.every },
      {
        one: gtPart`Every minute in ${{ months }}`,
        other: gtPart`Every ${{ count: shape.every }} minutes in ${{ months }}`,
      },
    )}`;
  return msg`${plural(
    { count: shape.every },
    {
      one: gtPart`Every hour at minute ${{ minute: shape.minute }} in ${{ months }}`,
      other: gtPart`Every ${{ count: shape.every }} hours at minute ${{ minute: shape.minute }} in ${{ months }}`,
    },
  )}`;
}

function monthNames(months: ReadonlyArray<number>, locale: string | undefined): string {
  // Cron months are Gregorian whatever calendar the locale prefers (`-u-ca-hebrew`, …).
  const name = new Intl.DateTimeFormat(locale, {
    month: "long",
    timeZone: "UTC",
    calendar: "gregory",
  });
  const names = months.map((month) => name.format(new Date(Date.UTC(2023, month - 1, 1))));
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(names);
}

/** The cron line in words, at the schedule's own clock time; the caller shows its time zone. */
export function cronInWords(cron: string, resolve: M = mSource, locale?: string): string {
  const shape = cronShape(cron);
  if (shape === null) return resolve(msg`On the schedule ${{ cron }}`);
  if (shape.kind === "every-minutes" || shape.kind === "every-hours")
    return resolve(intervalMessage(shape, locale));
  if (shape.months) {
    const time = timeOfDay(shape.hour, shape.minute, locale);
    const months = monthNames(shape.months, locale);
    switch (shape.kind) {
      case "daily":
        return resolve(msg`Every day in ${{ months }} at ${{ time }}`);
      case "weekdays":
        return resolve(msg`Every weekday in ${{ months }} at ${{ time }}`);
      case "weekly":
        return resolve(
          msg`Every ${{ days: dayNames(shape.days, locale) }} in ${{ months }} at ${{ time }}`,
        );
      case "monthly":
        return resolve(msg`On day ${{ day: shape.day }} of ${{ months }} at ${{ time }}`);
    }
  }
  switch (shape.kind) {
    case "daily":
      return resolve(msg`Every day at ${{ time: timeOfDay(shape.hour, shape.minute, locale) }}`);
    case "weekdays":
      return resolve(
        msg`Every weekday at ${{ time: timeOfDay(shape.hour, shape.minute, locale) }}`,
      );
    case "weekly":
      return resolve(
        msg`Every ${{ days: dayNames(shape.days, locale) }} at ${{ time: timeOfDay(shape.hour, shape.minute, locale) }}`,
      );
    case "monthly":
      return resolve(
        msg`On day ${{ day: shape.day }} of every month at ${{ time: timeOfDay(shape.hour, shape.minute, locale) }}`,
      );
  }
}

// The most days each month can have; February's 29 only in a leap year.
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Cron skips a month without the day (31 April, 29 February outside a leap year): said beside the
 * schedule, so "On day 31" isn't read as "the last day". Null when every month it runs in has it.
 */
export function cronSkippedMonthsNote(cron: string, resolve: M = mSource): string | null {
  const shape = cronShape(cron);
  if (shape === null || shape.kind !== "monthly" || shape.day < 29) return null;
  const months = shape.months ?? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const short = months.some(
    (month) => (MONTH_DAYS[month - 1] ?? 31) < shape.day || (month === 2 && shape.day === 29),
  );
  return short ? resolve(msg`Months without day ${{ day: shape.day }} are skipped.`) : null;
}

/** One due time in this device's time zone; Engine's text is not checked to be a time. */
export function dueTimeInWords(at: string, locale?: string, resolve: M = mSource): string {
  const time = new Date(at);
  if (Number.isNaN(time.getTime()))
    return resolve(msg({ context: "a due time that can't be read" })`Unknown`);
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(time);
}

/**
 * Where an automation runs. A cloud one is started by this computer when due until Engine
 * reports the cloud's own clock (`clock: cloud`), and from then on runs with every device off.
 */
export type AutomationPlace = "local" | "cloud-starts-here" | "cloud-runs-off";

export const automationPlace = (
  where: "local" | "cloud" | undefined,
  clock: "local" | "cloud" | undefined,
): AutomationPlace =>
  where !== "cloud" ? "local" : clock === "cloud" ? "cloud-runs-off" : "cloud-starts-here";

export function automationPlaceInWords(
  place: AutomationPlace,
  resolve: M = mSource,
): { readonly label: string; readonly detail: string } {
  switch (place) {
    case "local":
      return {
        label: resolve(msg("This computer")),
        detail: resolve(msg("Runs only while this computer is on")),
      };
    case "cloud-starts-here":
      return {
        label: resolve(msg({ context: "where an automation runs" })`Cloud`),
        detail: resolve(msg("Starts when this computer is on")),
      };
    case "cloud-runs-off":
      return {
        label: resolve(msg({ context: "where an automation runs" })`Cloud`),
        detail: resolve(msg("Runs while this computer is off")),
      };
  }
}

/** Engine's state word for a schedule, in the person's language where it is a known one. */
export function automationStateInWords(state: string, resolve: M = mSource): string {
  switch (state) {
    case "enabled":
      return resolve(msg({ context: "an automation's state" })`On`);
    case "disabled":
      return resolve(msg({ context: "an automation's state" })`Off`);
    case "running":
      return resolve(msg({ context: "an automation's state: a run is open" })`Running`);
    case "paused_by_budget":
      return resolve(msg("Paused: its spending cap is reached"));
    case "paused_by_policy":
      return resolve(msg("Paused: it needs enabling again"));
    case "unavailable":
      return resolve(msg("Paused: Cloud Workers can’t be reached"));
    default:
      return state.replaceAll("_", " ");
  }
}

/**
 * The terminal command that turns a schedule on: a file schedule names its checkout, an Engine one
 * the digest of the definition listed.
 */
export function automationEnableCommand(schedule: {
  readonly name: string;
  readonly source: "file" | "engine";
  readonly repo: string | null;
  readonly digest?: string | null;
}): string {
  const base = `libraos-engine schedule enable ${shellWord(schedule.name)}`;
  if (schedule.source === "engine")
    return `${base} --source engine${schedule.digest ? ` --digest ${shellWord(schedule.digest)}` : ""}`;
  return schedule.repo === null ? base : `${base} --repo ${shellWord(schedule.repo)}`;
}

function shellWord(value: string): string {
  return /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * What web and mobile send for a person's click. Enable and remove carry the digest of the
 * definition shown, so Engine changes nothing if it changed since; an Engine schedule without
 * one gets no such action (null), nor Enable one whose definition wasn't read whole.
 */
export function scheduleActionInput(
  action: AgentdScheduleAction,
  schedule: Pick<AgentdSchedule, "name" | "repo" | "source" | "digest" | "definition">,
): AgentdScheduleActionInput | null {
  const pinned = action === "enable" || action === "remove";
  if (pinned && schedule.source === "engine" && schedule.digest === null) return null;
  if (action === "enable" && schedule.definition === null) return null;
  return {
    name: schedule.name,
    action,
    source: schedule.source,
    ...(schedule.repo === null ? {} : { repo: schedule.repo }),
    ...(pinned && schedule.digest !== null ? { digest: schedule.digest } : {}),
  };
}

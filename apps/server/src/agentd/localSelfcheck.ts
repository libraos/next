import * as Schema from "effect/Schema";

// The local self-check: agentd's `selfcheck --local --json` groups this machine's problems
// (its ledger and the app's own logs) by the server self-check's fingerprint and redacts them,
// reading only and sending nothing. Here the app decides whether it may run, which of its logs it
// names, and what a report may carry once the person chooses to send one.

/** The app's logs in its `logs` directory the summary reads, when they exist. */
const SELFCHECK_LOG_FILES = [
  "server-child.log",
  "desktop.trace.ndjson",
  "server.trace.ndjson",
] as const;

export const SELFCHECK_SINCE = "7d";

/**
 * Per report: problems, samples per problem, characters per sample, bytes of the whole text. A
 * report is sent as `agentd feedback` text, which takes at most 5000 characters.
 */
export const REPORT_MAX_PROBLEMS = 20;
const REPORT_MAX_SAMPLES = 3;
export const REPORT_MAX_SAMPLE_CHARS = 300;
export const REPORT_MAX_BYTES = 5000;
const REPORT_MAX_VERSIONS = 10;
/** Reports one install may send in a day, so one broken install cannot flood the server. */
export const REPORTS_PER_DAY = 3;

/** The cross-tool `DO_NOT_TRACK=1` convention; the same spellings of "on" as the telemetry settings. */
export const isDoNotTrackSet = (env: Readonly<Record<string, string | undefined>>): boolean =>
  ["true", "yes", "on", "1", "y"].includes(env.DO_NOT_TRACK?.trim().toLowerCase() ?? "");

/**
 * Whether anything may be collected for reporting, or the person prompted about it: only once
 * they turned it on, and never with `DO_NOT_TRACK` set.
 */
export function selfcheckAllowed(
  settingOn: boolean,
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  return settingOn && !isDoNotTrackSet(env);
}

/** The app's own logs a summary may name with `--log`, in a fixed order; the caller keeps those that exist. */
export function selfcheckLogPaths(
  logsDir: string,
  join: (dir: string, file: string) => string,
): string[] {
  return SELFCHECK_LOG_FILES.map((file) => join(logsDir, file));
}

const Problem = Schema.Struct({
  fingerprint: Schema.String,
  kind: Schema.String,
  title: Schema.String,
  count: Schema.Number,
  first: Schema.String,
  latest: Schema.String,
  versions: Schema.NullOr(Schema.Array(Schema.String)),
  samples: Schema.NullOr(Schema.Array(Schema.String)),
});

const SelfcheckJson = Schema.Struct({
  local: Schema.Boolean,
  release: Schema.String,
  since: Schema.String,
  until: Schema.String,
  problems: Schema.NullOr(Schema.Array(Problem)),
});

const decodeSelfcheck = Schema.decodeUnknownOption(Schema.fromJsonString(SelfcheckJson));

export interface LocalProblem {
  readonly fingerprint: string;
  readonly kind: string;
  readonly title: string;
  readonly count: number;
  readonly first: string;
  readonly latest: string;
  readonly versions: ReadonlyArray<string>;
  readonly samples: ReadonlyArray<string>;
}

export interface LocalSelfcheck {
  readonly release: string;
  readonly since: string;
  readonly until: string;
  /** Most frequent first. */
  readonly problems: ReadonlyArray<LocalProblem>;
}

// selfcheck.go: "sc-" and the first 6 bytes of a sha256, in hex.
const FINGERPRINT = /^sc-[0-9a-f]{12}$/;
const KIND = /^[a-z_]{1,32}$/;

/** `selfcheck --local --json`, read; null when the output is not the local self-check's. */
export function readLocalSelfcheck(stdout: string): LocalSelfcheck | null {
  const parsed = decodeSelfcheck(stdout);
  if (parsed._tag === "None" || !parsed.value.local) return null;
  const { release, since, until } = parsed.value;
  const problems = (parsed.value.problems ?? [])
    .filter((p) => FINGERPRINT.test(p.fingerprint) && Number.isInteger(p.count) && p.count > 0)
    .map((p) => ({
      fingerprint: p.fingerprint,
      kind: p.kind,
      title: p.title,
      count: p.count,
      first: p.first,
      latest: p.latest,
      versions: p.versions ?? [],
      samples: p.samples ?? [],
    }))
    .toSorted((a, b) => b.count - a.count || a.fingerprint.localeCompare(b.fingerprint));
  return { release, since, until, problems };
}

// agentd redacts before it prints; this is a second pass on this machine, so that a line its
// rules missed is cut rather than sent.
const SCRUB: ReadonlyArray<readonly [RegExp, string]> = [
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>"],
  [/\b(?:https?|ssh|git|file):\/\/\S+/gi, "<url>"],
  [/[A-Za-z]:\\[^\s"'<>]+/g, "<path>"],
  [/\\\\[^\s"'<>]+/g, "<path>"],
  [/(?:~|\.{1,2})?\/[^\s"'<>/:]+(?:\/[^\s"'<>]*)+/g, "<path>"],
  [/\b(?:gh[pousr]|github_pat|sk|ad[ptw]|xox[abp])_[A-Za-z0-9_-]{8,}/gi, "<token>"],
  [/\bsk-[A-Za-z0-9_-]{8,}/g, "<token>"],
  [/\bBearer\s+\S+/gi, "Bearer <token>"],
  [/\b[A-Za-z0-9+/_-]{32,}={0,2}/g, "<token>"],
];

/** A sample line as a report may carry it: scrubbed again, on one line, within the cap. */
export function scrubSample(line: string): string {
  let out = line.replace(/\s+/g, " ").trim();
  for (const [pattern, replacement] of SCRUB) out = out.replace(pattern, replacement);
  return out.length > REPORT_MAX_SAMPLE_CHARS
    ? `${out.slice(0, REPORT_MAX_SAMPLE_CHARS - 1)}…`
    : out;
}

export interface SelfcheckReportProblem {
  readonly fingerprint: string;
  readonly kind: string;
  readonly count: number;
  readonly versions: ReadonlyArray<string>;
  readonly samples: ReadonlyArray<string>;
}

export interface SelfcheckReport {
  readonly selfcheck: 1;
  readonly release: string;
  readonly app: string;
  readonly since: string;
  readonly until: string;
  readonly problems: ReadonlyArray<SelfcheckReportProblem>;
  /** Problems found but left out by the caps. */
  readonly omitted: number;
}

const VERSION = /^v?\d+\.\d+\.\d+[0-9A-Za-z.+-]*$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function version(value: string): string {
  return VERSION.test(value) && value.length <= 64 ? value : "unknown";
}

function time(value: string): string {
  return TIME.test(value) ? value : "unknown";
}

// No trailing newline: agentd trims feedback text, and what is sent must be what was shown.
function reportText(report: SelfcheckReport): string {
  return JSON.stringify(report, null, 2);
}

function reportBytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * What a report holds: fingerprints, kinds, counts, versions and scrubbed sample lines; no title,
 * time or source, nothing else from the machine. `text` is shown to the person and is, byte for
 * byte, what is sent.
 */
export function buildSelfcheckReport(
  summary: LocalSelfcheck,
  appVersion: string,
): { readonly report: SelfcheckReport; readonly text: string } {
  const all = summary.problems.map((p): SelfcheckReportProblem => ({
    fingerprint: p.fingerprint,
    kind: KIND.test(p.kind) ? p.kind : "other",
    count: p.count,
    versions: [...new Set(p.versions.map(version))].slice(0, REPORT_MAX_VERSIONS),
    samples: p.samples.slice(0, REPORT_MAX_SAMPLES).map(scrubSample),
  }));
  let problems = all.slice(0, REPORT_MAX_PROBLEMS);
  const make = (): SelfcheckReport => ({
    selfcheck: 1,
    release: version(summary.release),
    app: version(appVersion),
    since: time(summary.since),
    until: time(summary.until),
    problems,
    omitted: all.length - problems.length,
  });
  let report = make();
  let text = reportText(report);
  while (problems.length > 0 && reportBytes(text) > REPORT_MAX_BYTES) {
    problems = problems.slice(0, -1);
    report = make();
    text = reportText(report);
  }
  return { report, text };
}

const ReportSchema = Schema.Struct({
  selfcheck: Schema.Literal(1),
  release: Schema.String,
  app: Schema.String,
  since: Schema.String,
  until: Schema.String,
  problems: Schema.Array(
    Schema.Struct({
      fingerprint: Schema.String,
      kind: Schema.String,
      count: Schema.Number,
      versions: Schema.Array(Schema.String),
      samples: Schema.Array(Schema.String),
    }),
  ),
  omitted: Schema.Number,
});
const decodeReport = Schema.decodeUnknownOption(Schema.fromJsonString(ReportSchema));

const count = (n: number) => Number.isInteger(n) && n >= 0;

/**
 * A report text as `buildSelfcheckReport` writes it, or null. A client sends back the text it
 * showed; anything a report may not hold (another field, a sample not scrubbed, a time or version
 * that is not one, a cap passed) is refused, so Send cannot carry other text off the machine.
 */
export function readSelfcheckReport(text: string): SelfcheckReport | null {
  if (reportBytes(text) > REPORT_MAX_BYTES) return null;
  const parsed = decodeReport(text);
  if (parsed._tag === "None") return null;
  const report: SelfcheckReport = parsed.value;
  if (reportText(report) !== text) return null;
  const valid =
    version(report.release) === report.release &&
    version(report.app) === report.app &&
    time(report.since) === report.since &&
    time(report.until) === report.until &&
    count(report.omitted) &&
    report.problems.length <= REPORT_MAX_PROBLEMS &&
    new Set(report.problems.map((p) => p.fingerprint)).size === report.problems.length &&
    report.problems.every(
      (p) =>
        FINGERPRINT.test(p.fingerprint) &&
        KIND.test(p.kind) &&
        count(p.count) &&
        p.count > 0 &&
        p.versions.length <= REPORT_MAX_VERSIONS &&
        new Set(p.versions).size === p.versions.length &&
        p.versions.every((v) => version(v) === v) &&
        p.samples.length <= REPORT_MAX_SAMPLES &&
        p.samples.every((s) => scrubSample(s) === s),
    );
  return valid ? report : null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The send times that still count against today's cap. One up to a day ahead counts too, so
 * setting the clock back does not free the cap; one further off does not block it for good.
 */
export function recentSends(sentAt: ReadonlyArray<number>, now: number): number[] {
  return sentAt.filter((at) => Number.isFinite(at) && Math.abs(now - at) < DAY_MS);
}

/** How many reports may still be sent now, given when earlier ones were sent. */
export function reportsLeftToday(sentAt: ReadonlyArray<number>, now: number): number {
  return Math.max(0, REPORTS_PER_DAY - recentSends(sentAt, now).length);
}

export interface LocalSelfcheckView {
  readonly summary: LocalSelfcheck;
  /** The report a Send would carry, exactly as it would be sent. */
  readonly report: string;
}

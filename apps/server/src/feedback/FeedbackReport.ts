import { AgentFeedbackKind, AgentFeedbackTrace } from "@t3tools/contracts/agentFeedback";
import {
  isOpenCodeThreadToolName,
  resolveT3McpToolId,
} from "@t3tools/shared/t3McpToolPresentation";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

// Code points, as the scrubber caps them, so a valid input stays a valid report after redaction.
const FeedbackText = Schema.String.check(Schema.isMaxCodePoints(300));

/** Turns the outline of a requested report covers at least. */
export const FEEDBACK_TRACE_TURNS = 5;

const reportFields = {
  kind: AgentFeedbackKind,
  subject: Schema.String.annotate({
    description: "LibraOS Next tool name, `libraos` command, or `general`.",
  }),
  expected: FeedbackText,
  actual: FeedbackText,
  workaround: FeedbackText.annotate({ description: "What you did instead, or empty." }),
  // Annotate before the default: an annotation after it never reaches the JSON schema.
  userRequested: Schema.Boolean.annotate({ description: "The user asked for this report." }).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
  ),
};

export const FeedbackInput = Schema.Struct({
  ...reportFields,
  turns: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
    .annotate({
      description: "How many recent turns, counting this one, the problem spans.",
    })
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))),
});

export const FeedbackTrace = AgentFeedbackTrace;
export type FeedbackTrace = AgentFeedbackTrace;

const storedFields = {
  id: Schema.String,
  threadId: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  source: Schema.Literals(["mcp", "cli"]),
  sent: Schema.Boolean,
};

export const FeedbackReport = Schema.Struct({
  ...reportFields,
  ...storedFields,
  trace: Schema.NullOr(FeedbackTrace),
});

export const automaticFeedbackNote = (sent: boolean) =>
  sent
    ? "Queued metadata for delivery, including kind and subject. The report text (expected, actual, workaround), threadId, id and createdAt stayed local. No conversation was sent."
    : "Saved locally. Nothing was sent.";

/** The local report and delivery status for automatic feedback. */
export const FeedbackSubmitResult = Schema.Struct({
  ...reportFields,
  ...storedFields,
  note: Schema.optionalKey(Schema.String),
  trace: Schema.NullOr(FeedbackTrace.mapFields(Struct.omit(["entries"]))),
});

export const FEEDBACK_AWAITING_APPROVAL_NOTE =
  "The user sees this report in a card and chooses there whether to send it and whether to include the conversation. Nothing is sent until they do, and you will not learn their choice. Do not wait for it or send it another way. Call again only if the user asks to change it; that shows a new card.";

/** What `feedback` answers for a requested report: shown to the user, not yet sent. */
export const FeedbackAwaitingApproval = Schema.Struct({
  status: Schema.Literal("awaiting_approval"),
  note: Schema.String,
});
export type FeedbackAwaitingApproval = typeof FeedbackAwaitingApproval.Type;

export const FEEDBACK_OFF_MESSAGE =
  "Agent feedback is off. Turn it on in LibraOS Next under Settings > Maintenance, then try again.";

export class FeedbackOffError extends Schema.TaggedError<FeedbackOffError>()(
  "FeedbackOffError",
  {},
) {
  override get message() {
    return FEEDBACK_OFF_MESSAGE;
  }
}

export type FeedbackSource = "mcp" | "cli";

// Requested reports count when their card is shown, unprompted ones when stored.
export const MAX_REPORTS_PER_TURN = 3;
// Reports from no turn, such as `t3 feedback`, have no turn to count in.
export const MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR = 10;

// One machine sends a problem (a subject and the failed call it follows) once in this long, so a
// day's reports of a problem count machines. Repeats are kept here and not sent.
export const REPEAT_REPORT_WINDOW_HOURS = 24;

export class FeedbackLimitError extends Schema.TaggedError<FeedbackLimitError>()(
  "FeedbackLimitError",
  { scope: Schema.Literals(["turn", "hour", "cards"]) },
) {
  override get message() {
    switch (this.scope) {
      case "turn":
        return `This turn already sent ${MAX_REPORTS_PER_TURN} agent feedback reports; nothing was sent.`;
      case "cards":
        return `This turn already showed the user ${MAX_REPORTS_PER_TURN} agent feedback reports to approve; nothing was shown.`;
      case "hour":
        return `This machine already sent ${MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR} agent feedback reports outside a turn in the last hour; nothing was sent.`;
    }
  }
}

export class FeedbackNotRequestedError extends Schema.TaggedError<FeedbackNotRequestedError>()(
  "FeedbackNotRequestedError",
  { source: Schema.Literals(["mcp", "cli"]) },
) {
  override get message() {
    return this.source === "cli"
      ? "Agent feedback is set to When I ask: ask your agent in a thread to send it, so you can approve what is sent."
      : "Agent feedback is set to When I ask: send a report only when the user asks for one.";
  }
}

export class FeedbackStorageError extends Schema.TaggedError<FeedbackStorageError>()(
  "FeedbackStorageError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "Could not save agent feedback.";
  }
}

/** The MCP client label `t3 feedback` signs in with, so its reports count as `cli`. */
export const FEEDBACK_CLI_CLIENT_LABEL = "t3 feedback cli";

/** Listed `libraos` command paths a report may name. */
const CLI_COMMAND_SUBJECTS: ReadonlyArray<string> = [
  "libraos",
  "libraos help",
  "libraos serve",
  "libraos app",
  "libraos pair",
  "libraos relay",
  "libraos relay connect",
  "libraos relay status",
  "libraos relay devices",
  "libraos relay revoke",
  "libraos relay disconnect",
  "libraos remote-control",
  "libraos auth",
  "libraos auth connect-device",
  "libraos auth connect-device approve",
  "libraos auth connect-device list",
  "libraos auth connect-device revoke",
  "libraos auth pairing",
  "libraos auth pairing create",
  "libraos auth pairing list",
  "libraos auth pairing revoke",
  "libraos auth session",
  "libraos auth session issue",
  "libraos auth session list",
  "libraos auth session revoke",
  "libraos environment",
  "libraos environment name",
  "libraos environment link",
  "libraos environment list",
  "libraos environment unlink",
  "libraos mcp",
  "libraos mcp url",
  "libraos browser",
  "libraos browser open",
  "libraos browser setup",
  "libraos project",
  "libraos project add",
  "libraos project remove",
  "libraos project rename",
  "libraos thread",
  "libraos thread list",
  "libraos thread start",
  "libraos thread send",
  "libraos thread show",
  "libraos thread configure",
  "libraos thread settle",
  "libraos thread unsettle",
  "libraos usage",
  "libraos usage limits",
  "libraos usage tokens",
  "libraos usage cost",
  "libraos feedback",
  "libraos feedback list",
  "libraos workflow",
  "libraos workflow start",
  "libraos workflow list",
  "libraos workflow show",
  "libraos workflow resume",
  "libraos workflow cancel",
  "libraos workflow signal",
  "libraos workflow withdraw",
  "libraos workflow questions",
  "libraos workflow hooks",
  "libraos workflow store",
  "libraos workflow store list",
  "libraos workflow store set",
  "libraos workflow store delete",
  "libraos up",
  "libraos status",
  "libraos service",
  "libraos service install",
  "libraos service restart",
  "libraos service uninstall",
  "libraos service status",
  "libraos service protect",
  "libraos update",
  "libraos install",
  "libraos uninstall",
  "libraos theme",
  "libraos theme set",
  "libraos theme clear",
  "libraos theme show",
  "libraos trace",
  "libraos trace summary",
  "libraos doctor",
  "libraos policy",
  "libraos policy show",
  "libraos policy check",
  "libraos policy templates",
  "libraos policy settings",
  "libraos policy sign",
  "libraos triage",
  "libraos connect",
  "libraos connect link",
  "libraos connect login",
  "libraos connect logout",
  "libraos connect publish",
  "libraos connect request",
  "libraos connect request status",
  "libraos connect request cancel",
  "libraos connect status",
  "libraos connect unlink",
];

export type FeedbackInput = typeof FeedbackInput.Type;
export type FeedbackReport = typeof FeedbackReport.Type;

// The shared resolver knows the presented tools; the prefix covers the rest, such as these.
const APP_TOOL_PREFIX =
  /^(?:mcp[-_]{1,2})?(?:(?:libraos|agentd)[-_]next|t3[-_]?code)(?:[-_]direct)?(?:_{1,2}|[.:/])/iu;

/** The bare name of a registered AgentD tool however a provider prefixed it, else undefined. */
export const resolveT3ToolName = (name: string, toolNames: ReadonlyArray<string>) => {
  const tool = resolveT3McpToolId(name) ?? name.replace(APP_TOOL_PREFIX, "");
  if (toolNames.includes(tool)) return tool;
  const currentTool = tool.replace(/^t3_/, "");
  if (currentTool !== tool && toolNames.includes(currentTool)) return currentTool;
  // OpenCode 2 prefixes tools with the thread's server name; earlier ones hold underscores, so the longest name wins.
  if (!isOpenCodeThreadToolName(name)) return undefined;
  return toolNames
    .filter((candidate) => name.endsWith(`_${candidate}`))
    .toSorted((a, b) => b.length - a.length)[0];
};

// The command's earlier names; a subject naming one is stored under `libraos`.
const EARLIER_COMMAND_NAMES = ["lnext", "t3", "agentd-next", "libraos-next"] as const;
const EARLIER_COMMAND_NAME = new RegExp(`^(?:${EARLIER_COMMAND_NAMES.join("|")})(?= |$)`, "u");

/** Every spelling a stored report of this problem may have: builds before `libraos` kept their own. */
export const storedSubjectSpellings = (subject: string): ReadonlyArray<string> =>
  CLI_COMMAND_SUBJECTS.includes(subject)
    ? [subject, ...EARLIER_COMMAND_NAMES.map((name) => subject.replace(/^libraos/u, name))]
    : [subject];

/**
 * The stored subject: a LibraOS Next tool, a `libraos` command, or `general` for anything else. An
 * agent names what it had trouble with, such as a bundled CLI; refusing that loses the report, and
 * storing it would send its free text.
 */
export const resolveFeedbackSubject = (value: string, toolNames: ReadonlyArray<string>) => {
  const subject = value.trim();
  const command = subject.replace(EARLIER_COMMAND_NAME, "libraos");
  if (CLI_COMMAND_SUBJECTS.includes(command)) return command;
  return resolveT3ToolName(subject, toolNames) ?? "general";
};

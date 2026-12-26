import { AgentFeedbackKind, AgentFeedbackTrace } from "@t3tools/contracts/agentFeedback";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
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
    description: "LibraOS Next tool name, `lnext` command, or `general`.",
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

/** Listed `t3` command paths a report may name. */
<<<<<<< HEAD
const CLI_COMMAND_SUBJECTS: ReadonlyArray<string> = [
  "lnext",
  "lnext help",
  "lnext serve",
  "lnext app",
  "lnext pair",
  "lnext relay",
  "lnext relay connect",
  "lnext relay status",
  "lnext relay devices",
  "lnext relay revoke",
  "lnext relay disconnect",
  "lnext remote-control",
  "lnext auth",
  "lnext auth connect-device",
  "lnext auth connect-device approve",
  "lnext auth connect-device list",
  "lnext auth connect-device revoke",
  "lnext auth pairing",
  "lnext auth pairing create",
  "lnext auth pairing list",
  "lnext auth pairing revoke",
  "lnext auth session",
  "lnext auth session issue",
  "lnext auth session list",
  "lnext auth session revoke",
  "lnext environment",
  "lnext environment name",
  "lnext environment link",
  "lnext environment list",
  "lnext environment unlink",
  "lnext mcp",
  "lnext mcp url",
  "lnext browser",
  "lnext browser open",
  "lnext browser setup",
  "lnext project",
  "lnext project add",
  "lnext project remove",
  "lnext project rename",
  "lnext thread",
  "lnext thread list",
  "lnext thread start",
  "lnext thread send",
  "lnext thread show",
  "lnext thread configure",
  "lnext usage",
  "lnext usage limits",
  "lnext usage tokens",
  "lnext usage cost",
  "lnext feedback",
  "lnext feedback list",
  "lnext workflow",
  "lnext workflow start",
  "lnext workflow list",
  "lnext workflow show",
  "lnext workflow resume",
  "lnext workflow cancel",
  "lnext workflow signal",
  "lnext workflow withdraw",
  "lnext workflow questions",
  "lnext workflow hooks",
  "lnext workflow store",
  "lnext workflow store list",
  "lnext workflow store set",
  "lnext workflow store delete",
  "lnext up",
  "lnext status",
  "lnext service",
  "lnext service install",
  "lnext service restart",
  "lnext service uninstall",
  "lnext service status",
  "lnext service protect",
  "lnext update",
  "lnext install",
  "lnext uninstall",
  "lnext theme",
  "lnext theme set",
  "lnext theme clear",
  "lnext theme show",
  "lnext trace",
  "lnext trace summary",
  "lnext doctor",
  "lnext policy",
  "lnext policy show",
  "lnext policy check",
  "lnext policy templates",
  "lnext policy settings",
  "lnext triage",
  "lnext connect",
  "lnext connect link",
  "lnext connect login",
  "lnext connect logout",
  "lnext connect publish",
  "lnext connect request",
  "lnext connect request status",
  "lnext connect request cancel",
  "lnext connect status",
  "lnext connect unlink",
=======
const T3_CLI_COMMANDS: ReadonlyArray<string> = [
  "t3",
  "t3 help",
  "t3 serve",
  "t3 app",
  "t3 pair",
  "t3 auth",
  "t3 auth connect-device",
  "t3 auth connect-device approve",
  "t3 auth connect-device list",
  "t3 auth connect-device revoke",
  "t3 auth pairing",
  "t3 auth pairing create",
  "t3 auth pairing list",
  "t3 auth pairing revoke",
  "t3 auth session",
  "t3 auth session issue",
  "t3 auth session list",
  "t3 auth session revoke",
  "t3 environment",
  "t3 environment name",
  "t3 environment link",
  "t3 environment list",
  "t3 environment unlink",
  "t3 mcp",
  "t3 mcp url",
  "t3 browser",
  "t3 browser open",
  "t3 browser setup",
  "t3 project",
  "t3 project add",
  "t3 project remove",
  "t3 project rename",
  "t3 thread",
  "t3 thread list",
  "t3 thread start",
  "t3 thread send",
  "t3 thread show",
  "t3 thread configure",
  "t3 thread settle",
  "t3 thread unsettle",
  "t3 usage",
  "t3 usage limits",
  "t3 usage tokens",
  "t3 usage cost",
  "t3 feedback",
  "t3 feedback list",
  "t3 workflow",
  "t3 workflow start",
  "t3 workflow list",
  "t3 workflow show",
  "t3 workflow resume",
  "t3 workflow cancel",
  "t3 workflow signal",
  "t3 workflow withdraw",
  "t3 workflow questions",
  "t3 workflow hooks",
  "t3 workflow store",
  "t3 workflow store list",
  "t3 workflow store set",
  "t3 workflow store delete",
  "t3 up",
  "t3 status",
  "t3 service",
  "t3 service install",
  "t3 service restart",
  "t3 service uninstall",
  "t3 service status",
  "t3 service protect",
  "t3 update",
  "t3 install",
  "t3 uninstall",
  "t3 theme",
  "t3 theme set",
  "t3 theme clear",
  "t3 theme show",
  "t3 trace",
  "t3 trace summary",
  "t3 doctor",
  "t3 policy",
  "t3 policy show",
  "t3 policy check",
  "t3 policy templates",
  "t3 policy settings",
  "t3 policy sign",
  "t3 triage",
  "t3 connect",
  "t3 connect link",
  "t3 connect login",
  "t3 connect logout",
  "t3 connect publish",
  "t3 connect request",
  "t3 connect request status",
  "t3 connect request cancel",
  "t3 connect status",
  "t3 connect unlink",
>>>>>>> upstream/main
];

export type FeedbackInput = typeof FeedbackInput.Type;
export type FeedbackReport = typeof FeedbackReport.Type;

// The shared resolver knows the presented tools; the prefix covers the rest, such as these.
const APP_TOOL_PREFIX =
  /^(?:mcp[-_]{1,2})?(?:agentd[-_]next|t3[-_]?code)(?:[-_]direct)?(?:_{1,2}|[.:/])/iu;

/** The bare name of a registered AgentD tool however a provider prefixed it, else undefined. */
export const resolveT3ToolName = (name: string, toolNames: ReadonlyArray<string>) => {
  const tool = resolveT3McpToolId(name) ?? name.replace(APP_TOOL_PREFIX, "");
  if (toolNames.includes(tool)) return tool;
  const currentTool = tool.replace(/^t3_/, "");
  if (currentTool !== tool && toolNames.includes(currentTool)) return currentTool;
  // OpenCode 2 prefixes tools with `agentd-next-<thread>_`, underscores and all: the longest name wins.
  if (!/^(?:agentd-next|t3-code)-/iu.test(name)) return undefined;
  return toolNames
    .filter((candidate) => name.endsWith(`_${candidate}`))
    .toSorted((a, b) => b.length - a.length)[0];
};

// The command's earlier names; a subject naming one is stored under `lnext`.
const EARLIER_COMMAND_NAME = /^(?:t3|agentd-next|libraos-next)(?= |$)/u;

/**
 * The stored subject: a LibraOS Next tool, an `lnext` command, or `general` for anything else. An
 * agent names what it had trouble with, such as a bundled CLI; refusing that loses the report, and
 * storing it would send its free text.
 */
export const resolveFeedbackSubject = (value: string, toolNames: ReadonlyArray<string>) => {
  const subject = value.trim();
  const command = subject.replace(EARLIER_COMMAND_NAME, "lnext");
  if (CLI_COMMAND_SUBJECTS.includes(command)) return command;
  return resolveT3ToolName(subject, toolNames) ?? "general";
};

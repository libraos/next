import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import {
  isAgentdHandoffOfferTool,
  isAgentdOfferWrapperTool,
  readAgentdHandoffOffer,
} from "@t3tools/shared/agentdHandoffOffer";
import { agentdHandoffFromToolItem } from "@t3tools/shared/toolOutput";
import * as Predicate from "effect/Predicate";

import {
  COMMAND_START,
  shellCode,
  shellScript,
} from "../orchestration-v2/PullRequestSyncReactor.ts";

// A turn's attempts to hand work to LibraOS Engine, each judged on its own, so one that ends
// without Engine's receipt (a timeout, a killed command) still tells the thread what became of it.

/** What one turn item says of the hand-offs it made. */
export interface OfferAttempt {
  /** The tasks Engine's own answers name. */
  readonly ids: ReadonlyArray<string>;
  /** The item shows its task's card itself. */
  readonly card: boolean;
  /** Engine's reason for each hand-off it refused. */
  readonly refusals: ReadonlyArray<string>;
  /** Hand-offs with neither: whether they made a task is not known. */
  readonly missing: number;
  /** An error line beside a missing answer: worth reading, no proof that no task was made. */
  readonly said?: string;
}

const MAX_REASON = 300;
const MAX_JSON_OBJECTS = 50;
const HANDOFF_ID = /^hof-[0-9a-f]{6,32}$/;
const CODE_MODE_TOOLS = new Set(["exec", "execute"]);

const ENGINE_NAME = "(?:agentd|libraos-engine|libraos-core)(?:\\.exe)?";
// `new` makes a task and starts its worker, as `handoff offer --worker` does.
const CLI_OFFER = new RegExp(
  `${COMMAND_START}(?:\\S*[\\\\/])?${ENGINE_NAME}(?:\\s+--?[\\w-]+)*\\s+(?:handoff\\s+offer|new)(?=$|[\\s;&|)])[^;&|\\n]*`,
  "gu",
);
// A failed `new` can leave its task behind, so its error is no refusal.
const CLI_NEW = new RegExp(`${ENGINE_NAME}(?:\\s+--?[\\w-]+)*\\s+new\\b`, "u");
const NOT_INSTALLED = new RegExp(`${ENGINE_NAME}: (?:command )?not found`, "u");
const ASKS_HELP = /\s(?:--help|-h)(?=\s|$)/u;
// `"/path with spaces/agentd" handoff offer`: quoted text otherwise never counts as a command.
const QUOTED_ENGINE = new RegExp(`(["'])(?:[^"'\\n]*[\\\\/])?(${ENGINE_NAME})\\1`, "gu");
// Segments beside the offer that print nothing of their own to mistake for Engine's answer.
const QUIET_SEGMENT = /^(?:&?$|(?:cd|echo|export|set|sleep|true|unset)(?=\s|$)|:|\w+=\S*$)/u;
const LINE_JOIN_OR_REDIRECT = /\\\r?\n|\d*>&\d|&>/gu;
const OUTPUT_FILTER = /(?<!\|)\|(?!\|)\s*(?:head|jq|tail|tee)\b(?:(?!&&)[^;|\n])*/gu;
// An id `jq -r .handoff` prints, or the one line of the answer a `grep` or `tail` kept.
const ID_LINE = /^\s*(?:"handoff":\s*)?"?(hof-[0-9a-f]{6,32})"?,?\s*$/gmu;

const CODE_MODE_OFFER =
  /handoff_offer["'\]]*\s*\(|\bcall["']?\s*:\s*["'`][\w.:/-]*handoff_offer["'`]/gu;

// Engine's MCP server starts each refusal with `error: `; Claude Code and OpenCode can add `Error: `.
// A harness's own failure of the call (a timeout, a dropped connection) has no such start.
const ENGINE_REFUSAL = /^(?:Error:\s*)?error:\s+(?=\S)/u;
// An error that can come after Engine took the hand-off is no refusal, whoever words it.
const MAY_HAVE_MADE_IT =
  /\bMCP error\b|tim(?:ed?|ing)[\s-]?out|deadline|connection|ECONN|\bEOF\b|socket|broken pipe|abort|cancel+ed|interrupted|disconnected|not connected|unreachable|panic|internal (?:server )?error|HTTP 5\d\d/iu;

function outputText(value: unknown, depth = 0): string {
  if (depth > 4) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value))
    return value
      .map((block) => outputText(block, depth + 1))
      .filter((text) => text !== "")
      .join("\n");
  if (!Predicate.isObject(value)) return "";
  if (typeof value.text === "string") return value.text;
  if (value.content !== undefined) return outputText(value.content, depth + 1);
  if (value.result !== undefined) return outputText(value.result, depth + 1);
  if (typeof value.error === "string") return value.error;
  return "";
}

/** One line of Engine's words for the thread: its first line, without a trace or a hint after it. */
export function clipped(text: string): string {
  const line = text.trim().split(/\r?\n/u, 1)[0]?.trim() ?? "";
  return line.length > MAX_REASON ? `${line.slice(0, MAX_REASON - 1)}…` : line;
}

/** The JSON objects printed in a text, on one line or indented as Engine's CLI prints them. */
function jsonObjects(text: string): ReadonlyArray<Record<string, unknown>> {
  const found: Array<Record<string, unknown>> = [];
  const read = (json: string) => {
    try {
      const data: unknown = JSON.parse(json);
      if (Predicate.isObject(data)) found.push(data);
    } catch {
      // Not JSON: a log line that starts with a brace.
    }
  };
  let open: Array<string> | undefined;
  for (const line of text.split(/\r?\n/u)) {
    if (found.length >= MAX_JSON_OBJECTS) break;
    if (line === "{") open = [line];
    else if (open !== undefined) {
      open.push(line);
      if (line !== "}") continue;
      read(open.join("\n"));
      open = undefined;
    } else if (line.trimStart().startsWith("{")) read(line);
  }
  return found;
}

// An offer's answer says where the task went (`to`, `placement`), `new`'s whether it started; a
// claim's or a show's says neither.
const answeredId = (data: Record<string, unknown>) =>
  typeof data.handoff === "string" &&
  HANDOFF_ID.test(data.handoff) &&
  ["placement", "to", "started"].some((key) => key in data)
    ? [data.handoff]
    : [];

/** Engine's refusal as `--json` prints it: `error` is its code or its words, `message` its words. */
function printedRefusal(data: Record<string, unknown>): ReadonlyArray<string> {
  if (typeof data.error !== "string" || "handoff" in data) return [];
  const text =
    [data.message, data.reason, data.error].find(
      (field): field is string => typeof field === "string" && field.trim() !== "",
    ) ?? "";
  return text === "" || MAY_HAVE_MADE_IT.test(`${data.error} ${text}`) ? [] : [clipped(text)];
}

function shellAttempt(input: string, output: string): OfferAttempt | undefined {
  if (!/handoff|\bnew\b/u.test(input)) return undefined;
  const code = shellCode(shellScript(input).replaceAll(QUOTED_ENGINE, "$2")).replaceAll(
    LINE_JOIN_OR_REDIRECT,
    " ",
  );
  const commands = (code.match(CLI_OFFER) ?? []).filter((offer) => !ASKS_HELP.test(offer));
  const offers = commands.length;
  if (offers === 0) return undefined;
  // Only output that nothing but the offers can have printed proves a refusal, or a bare id.
  const alone = code
    .replaceAll(OUTPUT_FILTER, "")
    .replaceAll(CLI_OFFER, "")
    .split(/&&|\|\||[;|\n]/u)
    .every((segment) => QUIET_SEGMENT.test(segment.trim()));
  const objects = jsonObjects(output);
  const answers = objects.flatMap(answeredId);
  const ids = [
    ...new Set(
      answers.length === 0 && alone
        ? Array.from(output.matchAll(ID_LINE), ([, id]) => id!)
        : answers,
    ),
  ];
  const errors = alone
    ? Array.from(output.matchAll(/^error: (.+)$/gmu), ([, text]) => clipped(text!))
    : [];
  const printed = objects.flatMap(printedRefusal);
  // `handoff offer` makes its task last, so its own error means there is none.
  const refusals =
    alone && !commands.some((command) => CLI_NEW.test(command))
      ? (printed.length > 0
          ? printed
          : errors.filter((text) => !MAY_HAVE_MADE_IT.test(text))
        ).slice(0, Math.max(0, offers - ids.length))
      : [];
  const missing = Math.max(0, offers - ids.length - refusals.length);
  // The shell found no Engine to ask.
  if (missing === offers && NOT_INSTALLED.test(output)) return undefined;
  const said = missing > 0 ? errors.find((text) => !refusals.includes(text)) : undefined;
  return { ids, card: false, refusals, missing, ...(said === undefined ? {} : { said }) };
}

type ToolItem = Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>;

/** How many hand-offs a tool call makes, and whether it is Engine's own tool answering for one. */
function toolOffers(item: ToolItem): { readonly count: number; readonly direct: boolean } {
  if (isAgentdHandoffOfferTool(item.toolName)) return { count: 1, direct: true };
  if (!isAgentdOfferWrapperTool(item.toolName)) return { count: 0, direct: false };
  if (CODE_MODE_TOOLS.has(item.toolName?.trim() ?? "")) {
    const script =
      typeof item.input === "string"
        ? item.input
        : Predicate.isObject(item.input)
          ? Object.values(item.input)
              .filter((value) => typeof value === "string")
              .join("\n")
          : "";
    return { count: script.match(CODE_MODE_OFFER)?.length ?? 0, direct: false };
  }
  // `tools_more` offers only through its `call`; `names: ["handoff_offer"]` just loads the tool.
  const call = Predicate.isObject(item.input) ? item.input.call : undefined;
  const offers = typeof call === "string" && isAgentdHandoffOfferTool(call);
  return { count: offers ? 1 : 0, direct: offers };
}

function toolAttempt(item: ToolItem): OfferAttempt | undefined {
  const { count, direct } = toolOffers(item);
  if (count === 0) return undefined;
  const carded = agentdHandoffFromToolItem(item);
  if (carded !== undefined)
    return { ids: [carded.id], card: true, refusals: [], missing: Math.max(0, count - 1) };
  const text = outputText(item.output);
  if (direct) {
    // Engine names no placement for an offer without a worker, so its row shows no card.
    const offer = jsonObjects(text).map(readAgentdHandoffOffer).find(Predicate.isNotUndefined);
    if (offer !== undefined) return { ids: [offer.id], card: false, refusals: [], missing: 0 };
    const refusal = ENGINE_REFUSAL.exec(text);
    if (refusal !== null && !MAY_HAVE_MADE_IT.test(text))
      return {
        ids: [],
        card: false,
        refusals: [clipped(text.slice(refusal[0].length))],
        missing: 0,
      };
  }
  const said = direct ? clipped(text) : "";
  return { ids: [], card: false, refusals: [], missing: count, ...(said === "" ? {} : { said }) };
}

/**
 * What one turn item says of the hand-offs it made: undefined when it made none, or never ran.
 * Only Engine's own answer settles one; an exit code, a harness's error or a kill leaves it unknown.
 */
export function offerAttempt(item: OrchestrationV2TurnItem): OfferAttempt | undefined {
  if (item.type !== "command_execution" && item.type !== "dynamic_tool") return undefined;
  // The person or a rule declined the call. An interrupted one can have reached Engine.
  if (item.toolNonExecutionKind !== undefined && item.toolNonExecutionKind !== "interrupted")
    return undefined;
  return item.type === "command_execution"
    ? shellAttempt(item.input, item.output ?? "")
    : toolAttempt(item);
}

export const OUTCOME_TITLE = "Task hand-off";

export const refusedMessage = (reason: string) => `LibraOS Engine refused the hand-off: ${reason}`;

const DONT_ASK_AGAIN =
  "Don't ask again yet: a task may already be running, and a second request could run the work twice.";

const mayBe = (titles: ReadonlyArray<string>) =>
  `LibraOS Engine has ${titles.length === 1 ? "a task" : "tasks"} made from this folder since then: ${titles
    .map((title) => `“${title}”`)
    .join(", ")}. The hand-off may have made ${
    titles.length === 1 ? "it" : "one of them"
  }, so look there first.`;

/** A lost answer, with the tasks Engine's record has that could be the hand-off's. */
export const unknownMessage = (said: string | undefined, titles: ReadonlyArray<string>) =>
  [
    "The hand-off to LibraOS Engine ended without an answer that names its task, so whether it made one is not known yet.",
    ...(said === undefined ? [] : [`It ended with: “${said}”.`]),
    titles.length > 0 ? mayBe(titles) : "If its answer still arrives, its task shows here.",
    DONT_ASK_AGAIN,
  ].join(" ");

/** Engine's record later shows a task the lost hand-off may have made. */
export const foundMessage = (titles: ReadonlyArray<string>) =>
  `The earlier hand-off's outcome is still not known. ${mayBe(titles)} ${DONT_ASK_AGAIN}`;

export const answeredMessage =
  "LibraOS Engine's answer to the earlier hand-off arrived: it made the task shown here.";

export const unresolvedMessage = (engineRead: boolean) =>
  `No answer arrived for the earlier hand-off, so it may still have made a task. ${
    engineRead
      ? "LibraOS Engine's latest tasks show none made from this folder since then, but that does not prove it failed"
      : "LibraOS Engine's tasks could not be read"
  }: ask LibraOS Engine for its tasks in this folder before asking again, so the work does not run twice.`;

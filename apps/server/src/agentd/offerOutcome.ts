import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import {
  isAgentdHandoffOfferTool,
  isAgentdOfferAnswer,
  isAgentdOfferWrapperTool,
} from "@t3tools/shared/agentdHandoffOffer";
import { agentdHandoffFromToolItem } from "@t3tools/shared/toolOutput";
import * as Predicate from "effect/Predicate";

// A turn's attempts to hand work to LibraOS Engine, each judged on its own, so one that ends
// without Engine's receipt (a timeout, a killed command) still tells the thread what became of it.

export type OfferAttempt =
  /** Engine's offer answer names the task; `card` when the item itself already shows it. */
  | { readonly kind: "accepted"; readonly id: string; readonly card: boolean }
  /** Engine's MCP server answered the offer call with an error. */
  | { readonly kind: "refused"; readonly reason: string }
  /** Still running, or ended with no receipt and no refusal from Engine. */
  | { readonly kind: "pending"; readonly settled: boolean };

// The command itself, at a command's start, not a search for its text: quoted words are dropped first.
const CLI_OFFER = /(?:^|[;&|(]|&&|\|\|)\s*(?:\S*\/)?agentd(?:\s+--?[\w-]+)*\s+handoff\s+offer\b/m;
const QUOTED = /'[^']*'|"(?:[^"\\]|\\.)*"/g;
const MAX_REASON = 300;
const SETTLED = new Set(["completed", "failed"]);
const CODE_MODE_TOOLS = new Set(["exec", "execute"]);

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
  if (typeof value.error === "string") return value.error;
  return "";
}

/** The last lines of a refusal, as the person reads it in the thread. */
export function refusalReason(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const reason = lines.slice(-3).join(" ");
  return reason.length > MAX_REASON ? `${reason.slice(0, MAX_REASON - 1)}…` : reason;
}

type CallItem = Extract<OrchestrationV2TurnItem, { type: "command_execution" | "dynamic_tool" }>;

const inputText = (item: Extract<CallItem, { type: "dynamic_tool" }>) =>
  typeof item.input === "string" ? item.input : JSON.stringify(item.input ?? null);

const isOfferCall = (item: OrchestrationV2TurnItem): item is CallItem => {
  if (item.type === "command_execution") return CLI_OFFER.test(item.input.replaceAll(QUOTED, "''"));
  if (item.type !== "dynamic_tool") return false;
  if (isAgentdHandoffOfferTool(item.toolName)) return true;
  if (!isAgentdOfferWrapperTool(item.toolName)) return false;
  // `tools_more` offers only through its `call`; `names: ["handoff_offer"]` just loads the tool.
  if (Predicate.isObject(item.input) && !CODE_MODE_TOOLS.has(item.toolName?.trim() ?? ""))
    return typeof item.input.call === "string" && isAgentdHandoffOfferTool(item.input.call);
  return inputText(item).includes("handoff_offer");
};

// A harness's own failure of the call (a timeout, a dropped connection) is not Engine's answer.
const TRANSPORT_FAILURE =
  /\bMCP error\b|time[sd]?[\s-]?out|timeout|connection|ECONN|socket|aborted|cancel+ed|interrupted|not connected|disconnected/i;

// Engine's answer to an offer, JSON on a line of its own: a bare task id in a log is no receipt.
function offerAnswerIn(output: string): string | undefined {
  for (const line of output.split(/\r?\n/)) {
    const text = line.trim();
    if (!text.startsWith("{")) continue;
    try {
      const data: unknown = JSON.parse(text);
      if (Predicate.isObject(data) && isAgentdOfferAnswer(data))
        return (data.handoff as string).trim();
    } catch {
      continue;
    }
  }
  return undefined;
}

/**
 * What one turn item says of a hand-off it made: undefined when it made none. Only Engine's own
 * answer settles it; anything else (an exit code, a client error, a kill) leaves it unknown.
 */
export function offerAttempt(item: OrchestrationV2TurnItem): OfferAttempt | undefined {
  if (!isOfferCall(item)) return undefined;
  const settled = SETTLED.has(item.status);
  if (item.type === "dynamic_tool") {
    const offer = agentdHandoffFromToolItem(item);
    if (offer !== undefined) return { kind: "accepted", id: offer.id, card: true };
    // The offer tool's own error result is Engine's MCP server answering, not a lost call.
    if (
      settled &&
      isAgentdHandoffOfferTool(item.toolName) &&
      Predicate.isObject(item.output) &&
      (item.output.isError === true || item.output.is_error === true)
    ) {
      const text = outputText(item.output);
      const reason = refusalReason(text);
      if (reason !== "" && !TRANSPORT_FAILURE.test(text)) return { kind: "refused", reason };
    }
    return { kind: "pending", settled };
  }
  const id = offerAnswerIn(item.output ?? "");
  return id === undefined ? { kind: "pending", settled } : { kind: "accepted", id, card: false };
}

export const OUTCOME_TITLE = "Task hand-off";

export const refusedMessage = (reason: string) => `LibraOS Engine refused the hand-off: ${reason}`;

/** A lost answer: the thread waits for the call's own late answer and never invites a retry. */
export const unknownMessage =
  "The hand-off to LibraOS Engine ended before its answer arrived, so whether it made a task is not known yet. If its answer still arrives, its task shows here. Don't ask again yet: a task may already be running, and a second request could run the work twice.";

export const unresolvedMessage =
  "No answer arrived for the earlier hand-off whose answer was lost, so it may still have made a task. A task missing from Background tasks does not mean it failed: ask LibraOS Engine for its tasks in this folder before asking again, so the work does not run twice.";

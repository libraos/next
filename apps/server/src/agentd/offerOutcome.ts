import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import {
  isAgentdHandoffOfferTool,
  isAgentdOfferWrapperTool,
} from "@t3tools/shared/agentdHandoffOffer";
import { agentdHandoffFromToolItem } from "@t3tools/shared/toolOutput";
import * as Predicate from "effect/Predicate";

// A turn's attempts to hand work to LibraOS Engine, so a turn that ends without Engine's receipt
// (a timeout, a killed command) still tells the thread what became of the submission.

export type OfferAttempt =
  | { readonly kind: "accepted" }
  | { readonly kind: "failed"; readonly reason: string }
  | { readonly kind: "unknown" };

// The command itself, not a search for its text (`grep "agentd handoff offer"`).
const CLI_OFFER = /(?:^|[;&|(]|\s)(?:\S*\/)?agentd(?:\s+--?\S+)*\s+handoff\s+offer\b/m;
const HANDOFF_ID = /\bhof-[0-9a-f]{6,32}\b/;
const KILLED = /\[killed\]|\btimed out\b|\bterminated\b/i;
const MAX_REASON = 300;
const SETTLED = new Set(["completed", "failed"]);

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

const isOfferCall = (item: OrchestrationV2TurnItem): item is CallItem => {
  if (item.type === "command_execution") return CLI_OFFER.test(item.input);
  if (item.type !== "dynamic_tool") return false;
  if (isAgentdHandoffOfferTool(item.toolName)) return true;
  if (!isAgentdOfferWrapperTool(item.toolName)) return false;
  const input = typeof item.input === "string" ? item.input : JSON.stringify(item.input ?? null);
  return input.includes("handoff_offer") || CLI_OFFER.test(input);
};

/**
 * What one turn item says of a hand-off it made: undefined when it made none. A call still running,
 * stopped or killed is unknown: Engine may have taken the task before its answer was lost.
 */
export function offerAttempt(item: OrchestrationV2TurnItem): OfferAttempt | undefined {
  if (!isOfferCall(item)) return undefined;
  if (item.type === "dynamic_tool" && agentdHandoffFromToolItem(item) !== undefined)
    return { kind: "accepted" };
  if (!SETTLED.has(item.status)) return { kind: "unknown" };
  const output =
    item.type === "command_execution" ? (item.output ?? "") : outputText(item.output ?? null);
  if (KILLED.test(output)) return { kind: "unknown" };
  const failed =
    item.status === "failed" ||
    (item.type === "command_execution"
      ? item.exitCode !== undefined && item.exitCode !== 0
      : Predicate.isObject(item.output) &&
        (item.output.isError === true || item.output.is_error === true));
  if (!failed) return HANDOFF_ID.test(output) ? { kind: "accepted" } : { kind: "unknown" };
  const reason = refusalReason(output);
  return reason === "" ? { kind: "unknown" } : { kind: "failed", reason };
}

export type OfferOutcome = Exclude<OfferAttempt, { kind: "accepted" }>;

/**
 * The turn's outcome to show, from its attempts in order: none once any was accepted (its card
 * shows it), else the last attempt's, since an earlier refusal was retried.
 */
export function turnOfferOutcome(attempts: ReadonlyArray<OfferAttempt>): OfferOutcome | undefined {
  if (attempts.length === 0 || attempts.some((attempt) => attempt.kind === "accepted"))
    return undefined;
  const last = attempts.at(-1)!;
  return last.kind === "accepted" ? undefined : last;
}

export const OUTCOME_TITLE = "Task hand-off";

/**
 * What Engine's own record said after the turn: no task from this folder made during it, one or
 * more that no thread here shows (possibly the lost one), or no answer.
 */
export type EngineRecordCheck = "none" | "unlinked" | "unread";

export function offerOutcomeMessage(outcome: OfferOutcome, engine: EngineRecordCheck): string {
  const head =
    outcome.kind === "failed"
      ? `LibraOS Engine refused the hand-off: ${outcome.reason}`
      : "The hand-off to LibraOS Engine ended before its answer arrived, so whether it made a task is unknown.";
  switch (engine) {
    case "none":
      return `${head} Engine had no task from it when the turn ended; if none appears in Background tasks, ask again.`;
    case "unlinked":
      return `${head} Engine has a task from this folder made during the turn, which may be this one: check Background tasks before asking again, so the work does not run twice.`;
    case "unread":
      return `${head} Engine could not be checked: look in Background tasks before asking again, so the work does not run twice.`;
  }
}

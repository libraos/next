import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import {
  isAgentdHandoffOfferTool,
  isAgentdOfferWrapperTool,
} from "@t3tools/shared/agentdHandoffOffer";
import { agentdHandoffFromToolItem } from "@t3tools/shared/toolOutput";
import * as Predicate from "effect/Predicate";

// A turn's attempts to hand work to LibraOS Engine, each judged on its own, so one that ends
// without Engine's receipt (a timeout, a killed command) still tells the thread what became of it.

export type OfferAttempt =
  /** Engine's receipt names the task; `card` when the item itself already shows it. */
  | { readonly kind: "accepted"; readonly id: string; readonly card: boolean }
  /** Engine itself said no. */
  | { readonly kind: "refused"; readonly reason: string }
  /** Still running, or ended with no receipt and no refusal from Engine. */
  | { readonly kind: "pending"; readonly settled: boolean };

// The command itself, not a search for its text (`grep "agentd handoff offer"`).
const CLI_OFFER = /(?:^|[;&|(]|\s)(?:\S*\/)?agentd(?:\s+--?\S+)*\s+handoff\s+offer\b/m;
const HANDOFF_ID = /\bhof-[0-9a-f]{6,32}\b/;
// Engine's CLI and MCP name a refusal `error: …`; the same prefix on a lost connection is not one.
const ENGINE_ERROR = /(?:^|\n)\s*(?:agentd:\s*)?error:\s*\S/i;
const TRANSPORT =
  /\[killed\]|timed? ?out|terminated|connection (?:reset|refused|closed)|econn|epipe|broken pipe|socket hang up|network|unexpected eof|\b5\d\d\b|signal/i;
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
  if (typeof value.error === "string") return `error: ${value.error}`;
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

const inputText = (item: CallItem) =>
  typeof item.input === "string" ? item.input : JSON.stringify(item.input ?? null);

const isOfferCall = (item: OrchestrationV2TurnItem): item is CallItem => {
  if (item.type === "command_execution") return CLI_OFFER.test(item.input);
  if (item.type !== "dynamic_tool") return false;
  if (isAgentdHandoffOfferTool(item.toolName)) return true;
  if (!isAgentdOfferWrapperTool(item.toolName)) return false;
  const input = inputText(item);
  return input.includes("handoff_offer") || CLI_OFFER.test(input);
};

const unquote = (value: string) => value.replaceAll(/\\(.)/g, "$1").trim();

/** The goal the attempt asked for, which names its task in Engine's list; undefined if unread. */
export function offerGoal(item: CallItem): string | undefined {
  if (item.type === "dynamic_tool" && Predicate.isObject(item.input)) {
    const input = item.input;
    const args = Predicate.isObject(input.arguments) ? input.arguments : input;
    if (typeof args.goal === "string" && args.goal.trim() !== "") return args.goal.trim();
  }
  const text = inputText(item);
  const cli = /--goal(?:=|\s+)(?:'([^']*)'|"((?:[^"\\]|\\.)*)")/.exec(text);
  if (cli !== null) return cli[1]?.trim() ?? unquote(cli[2] ?? "");
  const script = /\bgoal\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text);
  return script === null ? undefined : unquote(script[1]!);
}

/** What one turn item says of a hand-off it made: undefined when it made none. */
export function offerAttempt(item: OrchestrationV2TurnItem): OfferAttempt | undefined {
  if (!isOfferCall(item)) return undefined;
  if (item.type === "dynamic_tool") {
    const offer = agentdHandoffFromToolItem(item);
    if (offer !== undefined) return { kind: "accepted", id: offer.id, card: true };
  }
  const settled = SETTLED.has(item.status);
  const output =
    item.type === "command_execution" ? (item.output ?? "") : outputText(item.output ?? null);
  const killed =
    item.type === "command_execution" && item.exitCode !== undefined && item.exitCode >= 128;
  if (!settled || killed || TRANSPORT.test(output)) return { kind: "pending", settled };
  if (ENGINE_ERROR.test(output)) {
    const reason = refusalReason(output);
    if (reason !== "") return { kind: "refused", reason };
  }
  const id = HANDOFF_ID.exec(output)?.[0];
  return id === undefined ? { kind: "pending", settled } : { kind: "accepted", id, card: false };
}

export const OUTCOME_TITLE = "Task hand-off";

export const refusedMessage = (reason: string) => `LibraOS Engine refused the hand-off: ${reason}`;

/** A lost answer: Next keeps reading Engine for this hand-off's task instead of inviting a retry. */
export const unknownMessage = (watching: boolean) =>
  watching
    ? "The hand-off to LibraOS Engine ended before its answer arrived, so whether it made a task is not known yet. Next keeps checking LibraOS Engine and shows the task here if it has one; until then, look in Background tasks rather than ask again, so the work does not run twice."
    : "The hand-off to LibraOS Engine ended before its answer arrived, so whether it made a task is not known. Look in Background tasks before asking again, so the work does not run twice.";

export const unresolvedMessage =
  "LibraOS Engine still lists no task for the earlier hand-off whose answer was lost. Look in Background tasks before asking again, so the work does not run twice.";

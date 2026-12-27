import type { MessageId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";

import { queuedRunsInDeliveryOrder } from "../orchestration-v2/QueuedRunOrder.ts";

// Continue in Cloud with messages still queued (core#2258). The queue stays on the thread here,
// which sends nothing more once it moves, so a move that fails has nothing to put back.

type Queue = Pick<OrchestrationV2ThreadProjection, "runs" | "messages">;

/** What this server tells the agent by itself, such as a watch's news or a task's result. */
export const isAutomatic = (
  message: Pick<OrchestrationV2ConversationMessage, "notification" | "delegatedCompletion">,
) => message.notification !== undefined || message.delegatedCompletion !== undefined;

/** The messages somebody wrote that wait to be sent, in the order they would go out. */
export function queuedMessages(thread: Queue): ReadonlyArray<OrchestrationV2ConversationMessage> {
  const messages = new Map(thread.messages.map((message) => [message.id, message]));
  return queuedRunsInDeliveryOrder(thread).flatMap((run) => {
    const message = messages.get(run.userMessageId);
    return message === undefined || isAutomatic(message) ? [] : [message];
  });
}

/**
 * Whether something of the thread isn't part of its conversation: what is still queued, what was
 * removed from the queue, which keeps it with its cancelled run, and what a rewind discarded. A
 * message steered into a turn belongs to that turn's run instead.
 */
export function outsideConversation(
  runs: OrchestrationV2ThreadProjection["runs"],
): (part: Pick<OrchestrationV2ConversationMessage, "runId">) => boolean {
  const outside = new Set(
    runs.flatMap((run) =>
      run.status === "queued" ||
      run.status === "rolled_back" ||
      (run.status === "cancelled" && run.startedAt === null)
        ? [run.id]
        : [],
    ),
  );
  return ({ runId }) => runId !== null && outside.has(runId);
}

/**
 * Everything queued, for a move whose user was shown the messages `shown`; null when one they
 * weren't shown is queued, or one they were has been sent. An automatic one keeps nothing here: the
 * app doesn't show it in the queue, so a refusal for it could never be understood.
 */
export function queueLeftBehind(
  thread: Queue,
  shown: ReadonlyArray<MessageId>,
): ReadonlyArray<MessageId> | null {
  const runs = new Map(thread.runs.map((run) => [run.id, run.status]));
  const sent = thread.messages.some((message) => {
    if (!shown.includes(message.id) || message.runId === null || isAutomatic(message)) return false;
    const status = runs.get(message.runId);
    return status !== undefined && status !== "queued" && status !== "cancelled";
  });
  if (sent || queuedMessages(thread).some(({ id }) => !shown.includes(id))) return null;
  return thread.runs.flatMap((run) => (run.status === "queued" ? [run.userMessageId] : []));
}

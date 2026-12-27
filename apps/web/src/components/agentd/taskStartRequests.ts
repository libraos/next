import { AgentdStartTaskInput } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { randomUUID } from "../../lib/utils";

const KeyedRequest = Schema.Struct({ ...AgentdStartTaskInput.fields, idem: Schema.String });
type KeyedRequest = typeof KeyedRequest.Type;
const StoredRequest = Schema.fromJsonString(KeyedRequest);
const decode = Schema.decodeOption(StoredRequest);
const encode = Schema.encodeSync(StoredRequest);

/** What Engine's refusal of a keyed Start says of the task an earlier Start with the key made. */
export function keyedStartRefusal(message: string): "cancelled" | "changed" | null {
  if (/--idem key made, \S+, was cancelled/.test(message)) return "cancelled";
  return message.includes("idempotency key reused with different request") ? "changed" : null;
}

/**
 * The Starts whose answer hasn't come, by the task as the person wrote it. The next Start of the
 * same task sends the same request with the same key, which Engine answers with the task the first
 * one made. Storage carries them across a closed dialog, a scrolled-away card and a reload; what
 * this page wrote wins over it, so storage that fails can't bring back an older one.
 */
function makeTaskStartRequests(storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">) {
  const written = new Map<string, KeyedRequest | null>();
  const write = (key: string, request: KeyedRequest | null) => {
    written.set(key, request);
    try {
      if (request === null) storage().removeItem(key);
      else storage().setItem(key, encode(request));
    } catch {}
  };
  const read = (key: string): KeyedRequest | null => {
    const known = written.get(key);
    if (known !== undefined) return known;
    try {
      const stored = storage().getItem(key);
      return stored ? Option.getOrNull(decode(stored)) : null;
    } catch {
      return null;
    }
  };

  /**
   * `input` as it is to be sent. `task` is what the person wrote or chose: a push since
   * finished or another default budget is no new task, and Engine refuses a repeated key whose
   * request changed.
   */
  return (environmentId: EnvironmentId, task: unknown, input: AgentdStartTaskInput) => {
    const key = `agentd.unanswered-start.${JSON.stringify([environmentId, task])}`;
    const earlier = read(key);
    const request: KeyedRequest =
      earlier === null
        ? { ...input, idem: `next-${randomUUID()}` }
        : // Push chosen after a plain Start is another request. With the same key Engine takes it
          // only if the plain one never made a task.
          input.push === true && earlier.push !== true
          ? { ...input, idem: earlier.idem }
          : earlier;
    write(key, request);
    return {
      request,
      /** Engine answered: null for a task it named, else its refusal. */
      answered: (refusal: string | null) => {
        // Engine cancels a task whose worker it couldn't start, and its key makes no other.
        if (refusal === null || /\bhandoff \S+ was cancelled\b/.test(refusal)) write(key, null);
        else if (keyedStartRefusal(refusal) === "cancelled") write(key, null);
        else if (keyedStartRefusal(refusal) === "changed" && earlier !== null) write(key, earlier);
      },
    };
  };
}

export const taskStartRequest = makeTaskStartRequests(() => window.sessionStorage);

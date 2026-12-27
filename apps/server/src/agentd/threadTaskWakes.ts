import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

// When a handoff ends, LibraOS Engine types a note into the chat session that offered it, through
// Claude Code's messaging socket. Claude Code takes it as a prompt and runs a turn, which Next
// shows as the provider's "Background task completed." A thread that follows the handoff already
// gets ThreadTasks' turn with the result, so that wake is not shown as a second one.

type Absorbs = (threadId: ThreadId) => Effect.Effect<boolean>;

export class ThreadTaskWakes extends Context.Service<
  ThreadTaskWakes,
  {
    /** A provider wake in this thread that reported no background work of its own is Engine's note. */
    readonly absorbs: Absorbs;
    /** ThreadTasks answers `absorbs`; until it does, no wake is absorbed. */
    readonly answer: (absorbs: Absorbs) => Effect.Effect<void>;
  }
>()("t3/agentd/threadTaskWakes") {}

export const layer = Layer.effect(
  ThreadTaskWakes,
  Effect.gen(function* () {
    const current = yield* Ref.make<Absorbs>(() => Effect.succeed(false));
    return {
      absorbs: Effect.fn("ThreadTaskWakes.absorbs")(function* (threadId: ThreadId) {
        return yield* (yield* Ref.get(current))(threadId);
      }),
      answer: Effect.fn("ThreadTaskWakes.answer")(function* (absorbs: Absorbs) {
        yield* Ref.set(current, absorbs);
      }),
    };
  }),
);

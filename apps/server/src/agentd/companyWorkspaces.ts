import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";

import { LibraosGateway } from "../gateway/LibraosGateway.ts";
import { AgentdWorkspaceSessions } from "./AgentdWorkspaceSessions.ts";

type Sessions = Pick<AgentdWorkspaceSessions["Service"], "list" | "act">;

const NOT_SAVED = "LibraOS Engine doesn't list it as saved";

/** One look at Engine's list; fails while one of `closed` isn't open again. */
const openAgain = Effect.fn("CompanyWorkspaces.openAgain")(function* (
  sessions: Sessions,
  closed: Set<string>,
) {
  const listed = yield* sessions.list();
  if (listed.state !== "listed") return yield* Effect.fail("LibraOS Engine didn't list them");
  const reachable = listed.workspaces.filter(
    ({ name, localKey, ownGateway }) => localKey && ownGateway !== undefined && closed.has(name),
  );
  const answers = yield* Effect.forEach(
    // Signed out since, or switched to another team, Engine has no key of theirs to wake it with.
    reachable.filter(({ state, unmanaged }) => state === "saved" && unmanaged === undefined),
    ({ name }) =>
      sessions
        .act({ name, action: "wake" })
        .pipe(Effect.tap(({ kind }) => Effect.sync(() => kind !== "error" && closed.delete(name)))),
    { concurrency: "unbounded" },
  );
  const refused = answers.find((answer) => answer.kind === "error");
  if (refused?.kind === "error") return yield* Effect.fail(refused.error.message);
  // Engine can list one as running for a while after its gateway saved it.
  if (reachable.some(({ name }) => closed.has(name))) return yield* Effect.fail(NOT_SAVED);
});

/**
 * The company gateway closes a person's workspaces when their key ends (core#2155). Once a new one
 * is set they are opened again: LibraOS Engine's wake renews the model key inside, and the server
 * there starts again. Only those this computer can reach; one saved for another reason stays saved.
 */
export const keepOpen = (
  closedWorkspaces: LibraosGateway["Service"]["closedWorkspaces"],
  sessions: Sessions,
) =>
  closedWorkspaces.pipe(
    Effect.flatMap((closed) =>
      openAgain(sessions, new Set(closed)).pipe(
        Effect.retry({ times: 5, schedule: Schedule.spaced("1 minute") }),
        // Or the person woke it themselves.
        Effect.catchIf(
          (error) => error === NOT_SAVED,
          () => Effect.void,
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("LibraOS Next: a workspace its gateway closed didn't open again", {
            cause,
          }),
        ),
        // The gateway can name more meanwhile.
        Effect.forkChild,
      ),
    ),
    Effect.forever,
  );

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const { closedWorkspaces } = yield* LibraosGateway;
    yield* keepOpen(closedWorkspaces, yield* AgentdWorkspaceSessions).pipe(Effect.forkScoped);
  }),
);

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";

import { LibraosGateway } from "../gateway/LibraosGateway.ts";
import { AgentdWorkspaceSessions } from "./AgentdWorkspaceSessions.ts";

type Sessions = Pick<AgentdWorkspaceSessions["Service"], "list" | "act">;

const openAgain = Effect.fn("CompanyWorkspaces.openAgain")(function* (
  sessions: Sessions,
  closed: ReadonlyArray<string>,
) {
  const listed = yield* sessions.list();
  if (listed.state !== "listed") return yield* Effect.fail("LibraOS Engine didn't list them");
  const answers = yield* Effect.forEach(
    listed.workspaces.filter(
      ({ name, state, localKey, ownGateway }) =>
        localKey && ownGateway !== undefined && state === "saved" && closed.includes(name),
    ),
    ({ name }) => sessions.act({ name, action: "wake" }),
    { concurrency: "unbounded" },
  );
  const refused = answers.find((answer) => answer.kind === "error");
  if (refused?.kind === "error") return yield* Effect.fail(refused.error.message);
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
      openAgain(sessions, closed).pipe(
        Effect.retry({ times: 3, schedule: Schedule.spaced("1 minute") }),
        Effect.catchCause((cause) =>
          Effect.logWarning("LibraOS Next: a workspace its gateway closed didn't open again", {
            cause,
          }),
        ),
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

import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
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

/**
 * One look at Engine's list: each workspace running on the gateway gets its key renewed, unless it
 * is in `asked`. Fails while the list can't say of one whether it runs.
 */
const renewRunning = Effect.fn("CompanyWorkspaces.renewRunning")(function* (
  sessions: Sessions,
  origin: string,
  asked: Set<string>,
) {
  const listed = yield* sessions.list();
  if (listed.state !== "listed") return yield* Effect.fail("LibraOS Engine didn't list them");
  const there = listed.workspaces.filter(
    ({ localKey, ownGateway }) =>
      localKey && ownGateway !== undefined && (ownGateway.origin ?? origin) === origin,
  );
  yield* Effect.forEach(
    there.filter(
      ({ name, state, unmanaged }) =>
        state === "running" && unmanaged === undefined && !asked.has(name),
    ),
    ({ name }) => {
      asked.add(name);
      return sessions.act({ name, action: "renewKey" }).pipe(
        Effect.tap((answer) =>
          answer.kind === "error" && answer.error.code !== "engine_older"
            ? Effect.logInfo("LibraOS Next: a running workspace's key was not renewed", {
                workspace: name,
                code: answer.error.code,
              })
            : Effect.void,
        ),
        Effect.ignore,
      );
    },
    { concurrency: "unbounded", discard: true },
  );
  // As before Engine had the key, or while the gateway doesn't answer.
  if (
    there.some(
      ({ state, unmanaged }) =>
        unmanaged === "no_key" || (state === "unreachable" && unmanaged === undefined),
    )
  )
    return yield* Effect.fail("LibraOS Engine couldn't ask for one of them");
});

/**
 * A workspace's key for its models ends with the company key it was made with (core#2209). Once a
 * new one is set, LibraOS Engine is asked, once for each workspace that runs, to put a new key in
 * where the old one ended: nothing else would, until the workspace is saved and woken.
 */
export const renewKeys = Effect.fn("CompanyWorkspaces.renewKeys")(function* (
  newCompanyKey: LibraosGateway["Service"]["newCompanyKey"],
  sessions: Sessions,
) {
  // The key before a new one has nothing left to renew by.
  const renewing = yield* FiberHandle.make<void>();
  while (true) {
    const origin = yield* newCompanyKey;
    const asked = new Set<string>();
    yield* FiberHandle.run(
      renewing,
      renewRunning(sessions, origin, asked).pipe(
        // Engine answers from a list a few seconds old, which can be from before the key.
        Effect.retry({ times: 8, schedule: Schedule.spaced("15 seconds") }),
        Effect.ignore,
      ),
    );
  }
}, Effect.scoped);

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const { closedWorkspaces, newCompanyKey } = yield* LibraosGateway;
    const sessions = yield* AgentdWorkspaceSessions;
    yield* keepOpen(closedWorkspaces, sessions).pipe(Effect.forkScoped);
    yield* renewKeys(newCompanyKey, sessions).pipe(Effect.forkScoped);
  }),
);

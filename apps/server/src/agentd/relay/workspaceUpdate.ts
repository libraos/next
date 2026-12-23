import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { compareExactServiceVersions, isExactServiceVersion } from "../../cloud/serviceProtocol.ts";
import { ACTIVE_RUN_STATUSES } from "../../orchestration-v2/ThreadManagementService.ts";
import { isProcessAlive, readPersistedServerRuntimeState } from "../../serverRuntimeState.ts";

/**
 * Whether the server running here may be stopped for this CLI's own version (core#2177): `ready`,
 * `busy` while a chat runs, a background task it started included, `current` when it isn't older,
 * or `unknown` when nothing says which version runs.
 */
export type WorkspaceUpdateState =
  | { readonly update: "ready"; readonly from: string }
  | { readonly update: "busy" | "current" | "unknown" };

// Columns a server of any build with these chats has. A command or subagent can outlive its run.
const somethingRuns = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql<{ readonly runs: number }>`
    SELECT EXISTS(
      SELECT 1 FROM orchestration_v2_projection_runs WHERE status IN ${sql.in(ACTIVE_RUN_STATUSES)}
    ) OR EXISTS(
      SELECT 1 FROM orchestration_v2_projection_provider_threads
      WHERE json_array_length(payload_json, '$.pendingBackgroundTasks') > 0
    ) OR EXISTS(
      SELECT 1 FROM orchestration_v2_projection_runs AS run
      JOIN orchestration_v2_projection_turn_items AS item
        ON item.thread_id = run.thread_id AND item.run_id = run.run_id
      WHERE item.type IN ('command_execution', 'subagent')
        AND item.status IN ('pending', 'running', 'waiting')
        AND run.status <> 'rolled_back'
        AND run.ordinal = (
          SELECT max(ordinal) FROM orchestration_v2_projection_runs WHERE thread_id = run.thread_id
        )
    ) AS runs
  `;
  return found?.runs !== 0;
});

/** Reads only: an older server may be using the database, so nothing here migrates it. */
export const workspaceUpdateState = Effect.fn("agentd.workspaceUpdateState")(function* (input: {
  readonly serverRuntimeStatePath: string;
  readonly dbPath: string;
  readonly version: string;
}) {
  const running = yield* readPersistedServerRuntimeState(input.serverRuntimeStatePath).pipe(
    Effect.orElseSucceed(() => Option.none()),
  );
  const from =
    Option.isSome(running) && isProcessAlive(running.value.pid)
      ? (running.value.serverVersion ?? "")
      : "";
  if (!isExactServiceVersion(from) || !isExactServiceVersion(input.version))
    return { update: "unknown" } satisfies WorkspaceUpdateState;
  if (compareExactServiceVersions(from, input.version) >= 0)
    return { update: "current" } satisfies WorkspaceUpdateState;
  // Unreadable says nothing about a chat, so it counts as one.
  const busy = yield* somethingRuns.pipe(
    Effect.provide(NodeSqliteClient.layer({ filename: input.dbPath, readonly: true })),
    Effect.catchCause(() => Effect.succeed(true)),
  );
  return (busy ? { update: "busy" } : { update: "ready", from }) satisfies WorkspaceUpdateState;
});

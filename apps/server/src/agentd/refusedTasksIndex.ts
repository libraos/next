import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Threads marked as waiting on a task refused at start. Readers spell it the same, so they walk the
 * partial index and read no other thread's payload. In canonical JSON the token is only ever the
 * key itself: a quote inside text is escaped.
 */
export const REFUSED_TASKS_CONDITION = `deleted_at IS NULL
  AND instr(payload_json, '"agentdRefusedTasks":[{') > 0`;

/** Made at each start, not in a migration: the migration numbers are upstream's. */
export const createRefusedTasksIndex = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.unsafe(`
    CREATE INDEX IF NOT EXISTS agentd_projection_threads_refused_tasks_idx
    ON orchestration_v2_projection_threads(thread_id)
    WHERE ${REFUSED_TASKS_CONDITION}
  `);
});

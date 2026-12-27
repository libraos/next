// oxlint-disable effecttsgo/node-builtin-import -- the script LibraOS Engine runs in a workspace, run by a real shell on a real process.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import * as ServerConfig from "../../config.ts";
import { runMigrations } from "../../persistence/Migrations.ts";
import { installedCommand, stopForUpdateCommand } from "../agentdWorkspaceMachine.ts";
import { workspaceUpdateState } from "./workspaceUpdate.ts";

const AT = "2026-12-23T00:00:00.000Z";

it.live("a server is replaced only when it is older and no chat runs in it (core#2177)", () =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const layerDatabase = NodeSqliteClient.layer({ filename: config.dbPath });
    const ask = (from: string | null, dbPath = config.dbPath) =>
      Effect.gen(function* () {
        NodeFS.writeFileSync(
          config.serverRuntimeStatePath,
          JSON.stringify({
            version: 1,
            pid: process.pid,
            port: 3773,
            origin: "http://127.0.0.1:3773",
            startedAt: AT,
            ...(from === null ? {} : { serverVersion: from }),
          }),
        );
        return yield* workspaceUpdateState({ ...config, dbPath, version: "0.9.4" });
      });
    const change = (
      statement: (sql: SqlClient.SqlClient) => Effect.Effect<unknown, SqlError.SqlError>,
    ) => SqlClient.SqlClient.pipe(Effect.flatMap(statement), Effect.provide(layerDatabase));

    // It can't tell whether a chat runs: that counts as one.
    expect(yield* ask("0.9.3", `${config.dbPath}-missing`)).toEqual({ update: "busy" });
    yield* runMigrations().pipe(Effect.provide(layerDatabase));
    const idle = { update: "ready", from: "0.9.3" };
    expect(yield* ask("0.9.3")).toEqual(idle);
    expect(yield* ask("0.9.4-preview.20261223.4")).toMatchObject({ update: "ready" });
    expect(yield* ask("0.9.4")).toEqual({ update: "current" });
    expect(yield* ask("0.10.0")).toEqual({ update: "current" });
    expect(yield* ask(null)).toEqual({ update: "unknown" });

    yield* change(
      (sql) => sql`
        INSERT INTO orchestration_v2_projection_runs (
          run_id, thread_id, ordinal, provider, status, requested_at, payload_json
        ) VALUES ('run', 'thread', 1, 'codex', 'completed', ${AT}, '{}')
      `,
    );
    for (const status of ["preparing", "starting", "running", "waiting"]) {
      yield* change((sql) => sql`UPDATE orchestration_v2_projection_runs SET status = ${status}`);
      expect(yield* ask("0.9.3")).toEqual({ update: "busy" });
    }
    yield* change((sql) => sql`UPDATE orchestration_v2_projection_runs SET status = 'completed'`);
    expect(yield* ask("0.9.3")).toEqual(idle);

    // A command its turn left running.
    yield* change(
      (sql) => sql`
        INSERT INTO orchestration_v2_projection_turn_items (
          turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json
        ) VALUES ('item', 'thread', 'run', 1, 'command_execution', 'running', ${AT}, '{}')
      `,
    );
    expect(yield* ask("0.9.3")).toEqual({ update: "busy" });
    yield* change(
      (sql) => sql`UPDATE orchestration_v2_projection_turn_items SET status = 'completed'`,
    );
    expect(yield* ask("0.9.3")).toEqual(idle);
    yield* change(
      (sql) => sql`
        INSERT INTO orchestration_v2_projection_provider_threads (
          provider_thread_id, thread_id, provider, status, updated_at, payload_json
        ) VALUES ('p', 'thread', 'codex', 'idle', ${AT}, '{"pendingBackgroundTasks":[{"taskId":"t"}]}')
      `,
    );
    expect(yield* ask("0.9.3")).toEqual({ update: "busy" });
  }).pipe(
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "workspace-update-" }).pipe(
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
    Effect.scoped,
  ),
);

it.live.each([
  { said: { update: "busy" }, managed: "managed", stops: false },
  { said: { update: "ready", from: "0.7.1" }, managed: "managed", stops: true },
  // Another launcher's server, which the stop script leaves too.
  { said: { update: "ready", from: "0.7.1" }, managed: "external", stops: false },
])("the script stops a $managed server that says $said.update: $stops (core#2177)", (row) =>
  Effect.gen(function* () {
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "workspace-script-"));
    const write = (file: string, text: string) => {
      NodeFS.mkdirSync(NodePath.dirname(NodePath.join(home, file)), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(home, file), text, { mode: 0o700 });
    };
    const run = (stdin: string) =>
      NodeChildProcess.spawnSync("sh", ["-s"], {
        input: stdin,
        env: { HOME: home, PATH: process.env.PATH },
        encoding: "utf8",
      });
    const version = ".t3/runtime/versions/0.7.2";
    write(`${version}/t3`, `#!/bin/sh\necho '${JSON.stringify(row.said)}'\n`);
    write(`${version}/.install-complete`, "0.7.2");
    write("server.cjs", "process.stdout.write('up'); setInterval(() => {}, 1000);");
    const server = NodeChildProcess.spawn(
      process.execPath,
      [NodePath.join(home, "server.cjs"), "serve", "--host", "127.0.0.1", "--port", "3773"],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        server.kill("SIGKILL");
        NodeFS.rmSync(home, { recursive: true, force: true });
      }),
    );
    const exited = new Promise((resolve) => server.once("exit", resolve));
    yield* Effect.promise(() => new Promise((resolve) => server.stdout.once("data", resolve)));
    const launch = ".t3/ssh-launch/libraos-workspace-dev";
    write(`${launch}/pid`, String(server.pid));
    write(`${launch}/managed`, row.managed);
    write(`${launch}/run-t3.sh`, "the older server's own CLI");

    const { stdout, status, stderr } = run(
      stopForUpdateCommand("dev", { archiveVersion: "0.7.2" }).stdin,
    );
    expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
    const said = row.managed === "managed" ? row.said : { update: "unknown" };
    expect(
      stdout
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as unknown),
    ).toEqual([said, ...(row.stops ? [{ stopped: true }] : [])]);
    if (row.stops) yield* Effect.promise(() => exited);
    else expect([server.exitCode, server.signalCode]).toEqual([null, null]);
    expect(NodeFS.readFileSync(NodePath.join(home, launch, "run-t3.sh"), "utf8")).toBe(
      "the older server's own CLI",
    );
    expect(run(installedCommand("dev").stdin).stdout.trim()).toBe('{"installed":"0.7.2"}');
  }).pipe(Effect.scoped),
);

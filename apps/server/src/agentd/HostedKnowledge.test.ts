import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import type { AgentdHostedKnowledgeError } from "@t3tools/contracts/agentdHostedKnowledge";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as AgentdBridge from "./AgentdBridge.ts";
import * as HostedKnowledge from "./HostedKnowledge.ts";

// A fake LibraOS Engine: its answers are worded as Engine's cloud-knowledge doctor check,
// `cloud connect` and `cloud disconnect` word them (internal/agentd/cloudknowledge.go).

const URL = "https://acme.libraos.com";
const KEY_FILE = "/home/alice/.agentd/.secrets/cloud-key";

const output = (stdout: string, code = 0, stderr = ""): ProcessRunner.ProcessRunOutput => ({
  stdout,
  stderr,
  code: ChildProcessSpawner.ExitCode(code),
  timedOut: false,
  stdoutTruncated: false,
  stderrTruncated: false,
  stdoutInvalidUtf8: false,
  stderrInvalidUtf8: false,
});

const NO_RUNTIME = {
  id: "runtime",
  status: "optional",
  detail: "none configured; search and ask use find without one, the mirror needs one",
};
const RUNTIME = { id: "runtime", status: "pass", detail: "http://127.0.0.1:8090 is healthy" };
const ACCEPTED = {
  id: "activation",
  status: "pass",
  detail: "not linked (optional); EULA 3.5 accepted",
};
const NOT_ACCEPTED = {
  id: "activation",
  status: "optional",
  detail: "not linked (optional); the EULA is not accepted on this machine yet",
};
const knowledge = (status: string, detail: string) => ({ id: "cloud-knowledge", status, detail });
const OFF = knowledge(
  "optional",
  "not connected; search and ask use the local ledger (find) or a local Runtime",
);
const ON = knowledge(
  "pass",
  `${URL} is reachable and its search answers: collection agentd-ledger has 412 documents by the server's record (3.1 MB of 100 MB), vector true`,
);
const doctor = (...checks: ReadonlyArray<object>) =>
  JSON.stringify({ ok: true, set_up: true, checks: [ACCEPTED, ...checks] });

const PLAN = {
  bytes: 48213,
  collection: "agentd-ledger",
  counts: { handoff: 20, issue: 12, pr: 30, session: 4 },
  documents: 66,
  key_file: KEY_FILE,
  url: URL,
};
// What a failed connect prints: its preview on stderr, then Engine's error line.
const PREVIEW_TEXT = `libraos-engine cloud connect turns on the cloud knowledge base at ${URL} (collection agentd-ledger).
Scope: the entire ledger at /home/alice/.agentd/ledger.db (configuration root /home/alice/.agentd), across all repositories and all users sharing it.
Key: the file ${KEY_FILE} (sent only as the Authorization header to ${URL}).`;
const refused = (line: string) => output("", 1, `${PREVIEW_TEXT}\nerror: ${line}\n`);

const backgroundPolicy = BackgroundPolicy.BackgroundPolicy.of({
  reportClientActivity: () => Effect.void,
  removeRpcClient: () => Effect.void,
  snapshot: Effect.die("unused"),
  shouldRunScopeWork: () => Effect.succeed(true),
  shouldRunOpportunisticWork: Effect.succeed(true),
  shouldRunHostWork: Effect.succeed(true),
});

/** The service over the real bridge and a fake Engine; `runs` is every command it was given. */
const makeService = (engine: (args: ReadonlyArray<string>) => ProcessRunner.ProcessRunOutput) =>
  Effect.gen(function* () {
    const runs: Array<ProcessRunner.ProcessRunInput> = [];
    const bridge = yield* AgentdBridge.make().pipe(
      Effect.provideService(ProcessRunner.ProcessRunner, {
        run: (input) => {
          runs.push(input);
          return Effect.succeed(engine(input.args));
        },
      }),
      Effect.provideService(BackgroundPolicy.BackgroundPolicy, backgroundPolicy),
      Effect.provideService(HostProcess.Environment, { AGENTD_BIN: process.execPath }),
      Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
    );
    const service = yield* HostedKnowledge.make().pipe(
      Effect.provideService(AgentdBridge.AgentdBridge, bridge),
    );
    return { service, runs };
  });

const commands = (runs: ReadonlyArray<ProcessRunner.ProcessRunInput>) =>
  runs.map((run) => run.args.join(" "));
const flipped = <A>(effect: Effect.Effect<A, AgentdHostedKnowledgeError>) => Effect.flip(effect);

describe("HostedKnowledge", () => {
  it.effect("reads off, on with its documents and size, and why it is unavailable", () =>
    Effect.gen(function* () {
      let answer = doctor(NO_RUNTIME, OFF);
      const { service } = yield* makeService(() => output(answer));
      expect(yield* service.status).toEqual({ state: "off", connected: false });

      answer = doctor(NO_RUNTIME, ON);
      expect(yield* service.status).toEqual({
        state: "on",
        connected: true,
        url: URL,
        collection: "agentd-ledger",
        documents: 412,
        size: "3.1 MB of 100 MB",
      });

      // A configured Runtime keeps priority: said instead of the switch, with Turn off when on.
      answer = doctor(RUNTIME, OFF);
      expect(yield* service.status).toEqual({
        state: "unavailable",
        connected: false,
        reason: "runtimeConfigured",
      });
      answer = doctor(
        RUNTIME,
        knowledge("pass", `${URL} is connected but not used: the local [runtime] keeps priority`),
      );
      expect(yield* service.status).toEqual({
        state: "unavailable",
        connected: true,
        url: URL,
        reason: "runtimeConfigured",
      });

      // The key lacks the scope: the code and scope decide, not the message around them.
      answer = doctor(
        NO_RUNTIME,
        knowledge(
          "optional",
          `${URL} is not usable (cloud knowledge base: HTTP 403 missing_scope: this key may not do that); search and ask fall back to local find`,
        ),
      );
      expect(yield* service.status).toEqual({
        state: "unavailable",
        connected: true,
        url: URL,
        reason: "missingScope",
        scope: "knowledge",
      });

      const unreachable = `${URL} is not usable (cloud knowledge base: HTTP 503 unavailable); search and ask fall back to local find`;
      answer = doctor(NO_RUNTIME, knowledge("optional", unreachable));
      expect(yield* service.status).toEqual({
        state: "unavailable",
        connected: true,
        url: URL,
        reason: "notUsable",
        message: unreachable,
      });

      answer = JSON.stringify({ set_up: true, checks: [NOT_ACCEPTED, NO_RUNTIME, OFF] });
      expect(yield* service.status).toMatchObject({
        state: "unavailable",
        reason: "eulaNotAccepted",
      });

      // An Engine from before `cloud connect` has no cloud-knowledge check.
      answer = doctor(NO_RUNTIME);
      expect(yield* service.status).toMatchObject({ state: "unavailable", reason: "engineTooOld" });
    }),
  );

  it.effect("reads an Engine that is not set up as unavailable, not as a failure", () =>
    Effect.gen(function* () {
      const { service } = yield* makeService(() =>
        output("", 78, "LibraOS Engine is not set up yet; run libraos-engine init"),
      );
      expect(yield* service.status).toEqual({
        state: "unavailable",
        connected: false,
        reason: "notSetUp",
      });
    }),
  );

  it.effect("previews with a dry run that writes nothing, and names no key or key file", () =>
    Effect.gen(function* () {
      const { service, runs } = yield* makeService((args) =>
        args[0] === "doctor"
          ? output(doctor(NO_RUNTIME, OFF))
          : output(
              JSON.stringify({
                ...PLAN,
                dry_run: true,
                note: "dry run: nothing was written or uploaded",
              }),
            ),
      );
      const preview = yield* service.preview({ url: `${URL}/` });
      expect(preview).toEqual({
        url: URL,
        collection: "agentd-ledger",
        documents: 66,
        bytes: 48213,
        counts: { pullRequests: 30, issues: 12, testRuns: 0, handoffs: 20, sessions: 4 },
        keyFile: KEY_FILE,
      });
      yield* service.preview({});
      expect(commands(runs)).toEqual([
        "doctor --json",
        `cloud connect --url ${URL} --dry-run`,
        "doctor --json",
        "cloud connect --dry-run",
      ]);
      expect(runs.every((run) => run.stdin === undefined)).toBe(true);
    }),
  );

  it.effect("asks for the address when Engine has none, and refuses one that is not https", () =>
    Effect.gen(function* () {
      const { service, runs } = yield* makeService((args) =>
        args[0] === "doctor"
          ? output(doctor(NO_RUNTIME, OFF))
          : refused(
              "libraos-engine cloud connect needs --url https://WORKSPACE.host (your workspace's address); nothing was changed or uploaded",
            ),
      );
      expect(yield* flipped(service.preview({}))).toMatchObject({ reason: "needsAddress" });
      runs.length = 0;
      for (const url of ["http://acme.libraos.com", "https://user:pass@acme.libraos.com", "acme"]) {
        expect(yield* flipped(service.preview({ url }))).toMatchObject({
          reason: "invalidAddress",
        });
        expect(yield* flipped(service.connect({ url }))).toMatchObject({
          reason: "invalidAddress",
        });
      }
      expect(runs).toEqual([]);
    }),
  );

  it.effect("offers no preview where a Runtime, the EULA or an old Engine stops it", () =>
    Effect.gen(function* () {
      let answer = doctor(RUNTIME, OFF);
      const { service, runs } = yield* makeService((args) =>
        args[0] === "doctor" ? output(answer) : output(JSON.stringify(PLAN)),
      );
      expect(yield* flipped(service.preview({ url: URL }))).toMatchObject({
        reason: "runtimeConfigured",
      });
      answer = JSON.stringify({ set_up: true, checks: [NOT_ACCEPTED, NO_RUNTIME, OFF] });
      expect(yield* flipped(service.preview({ url: URL }))).toMatchObject({
        reason: "eulaNotAccepted",
      });
      answer = doctor(NO_RUNTIME);
      expect(yield* flipped(service.preview({ url: URL }))).toMatchObject({
        reason: "engineTooOld",
      });
      expect(commands(runs).filter((command) => command.startsWith("cloud"))).toEqual([]);
    }),
  );

  it.effect("connects only the confirmed address, with --yes for Engine's own question", () =>
    Effect.gen(function* () {
      const { service, runs } = yield* makeService(() =>
        output(JSON.stringify({ ...PLAN, connected: true, uploaded: 66, failed: 0 })),
      );
      expect(yield* service.connect({ url: URL })).toEqual({ uploaded: 66, failed: 0 });
      expect(commands(runs)).toEqual([`cloud connect --url ${URL} --yes`]);
      expect(runs[0]?.stdin).toBeUndefined();
      expect(yield* flipped(service.connect({ url: "" }))).toMatchObject({
        reason: "invalidAddress",
      });
    }),
  );

  it.effect("says why a connect was refused, with Engine's line and not its preview", () =>
    Effect.gen(function* () {
      let answer = refused(
        "cloud knowledge base: HTTP 403 missing_scope: the key lacks a scope; the config was not changed and nothing was uploaded",
      );
      const { service } = yield* makeService(() => answer);
      expect(yield* flipped(service.connect({ url: URL }))).toEqual(
        expect.objectContaining({
          reason: "missingScope",
          scope: "knowledge",
          message:
            "cloud knowledge base: HTTP 403 missing_scope: the key lacks a scope; the config was not changed and nothing was uploaded",
        }),
      );

      answer = refused(`cloud.knowledge.key_file ${KEY_FILE} cannot be read`);
      expect(yield* flipped(service.connect({ url: URL }))).toMatchObject({ reason: "noKey" });

      answer = refused(
        "cloud knowledge base: HTTP 401 the key was refused; the config was not changed and nothing was uploaded",
      );
      expect(yield* flipped(service.connect({ url: URL }))).toMatchObject({
        reason: "keyRefused",
      });

      answer = output(
        "",
        1,
        "eula        needs a terminal to accept the EULA; run libraos-engine init in a terminal, or libraos-engine activate --code-file FILE --accept-eula\n",
      );
      expect(yield* flipped(service.connect({ url: URL }))).toMatchObject({
        reason: "eulaNotAccepted",
      });

      answer = output("", 1, "error: unknown command cloud connect\n");
      expect(yield* flipped(service.connect({ url: URL }))).toMatchObject({
        reason: "engineTooOld",
      });

      answer = output("", 78, "LibraOS Engine is not set up yet");
      expect(yield* flipped(service.connect({ url: URL }))).toMatchObject({ reason: "notSetUp" });
    }),
  );

  it.effect("turns off keeping or deleting the uploaded copy, as the person chose", () =>
    Effect.gen(function* () {
      let answer = output(
        JSON.stringify({
          url: URL,
          collection: "agentd-ledger",
          disconnected: true,
          deleted: false,
          note: "the cloud collection is kept; agentd cloud disconnect --delete deletes it",
        }),
      );
      const { service, runs } = yield* makeService(() => answer);
      expect(yield* service.disconnect({ deleteCopy: false })).toEqual({ deleted: false });
      answer = output(JSON.stringify({ url: URL, disconnected: true, deleted: true }));
      expect(yield* service.disconnect({ deleteCopy: true })).toEqual({ deleted: true });
      expect(commands(runs)).toEqual(["cloud disconnect --keep", "cloud disconnect --delete"]);

      // Already off: turning off again is not an error.
      answer = output(
        "",
        1,
        "error: no cloud knowledge base is configured; nothing to disconnect\n",
      );
      expect(yield* service.disconnect({ deleteCopy: false })).toEqual({ deleted: false });

      answer = output(
        "",
        1,
        "error: disconnected, but the cloud collection was not deleted: cloud knowledge base: HTTP 503 unavailable; run libraos-core cloud disconnect --delete again\n",
      );
      expect(yield* flipped(service.disconnect({ deleteCopy: true }))).toMatchObject({
        reason: "failed",
        message:
          "disconnected, but the cloud collection was not deleted: cloud knowledge base: HTTP 503 unavailable; run libraos-core cloud disconnect --delete again",
      });
    }),
  );
});

describe("missingScope", () => {
  it("reads the scope named with the code, else the knowledge base's own", () => {
    expect(HostedKnowledge.missingScope("HTTP 403 forbidden")).toBeNull();
    expect(
      HostedKnowledge.missingScope('{"error":{"code":"missing_scope","scope":"knowledge"}}'),
    ).toBe("knowledge");
    expect(HostedKnowledge.missingScope("HTTP 403 missing_scope: needs scope workers")).toBe(
      "workers",
    );
    expect(HostedKnowledge.missingScope("HTTP 403 missing_scope: not allowed")).toBe("knowledge");
  });
});

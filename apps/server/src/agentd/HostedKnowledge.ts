import type { AgentdDoctorJson, AgentdError } from "@t3tools/contracts/agentd";
import {
  AgentdHostedKnowledgeError,
  type AgentdHostedKnowledgeConnected,
  type AgentdHostedKnowledgeConnectInput,
  type AgentdHostedKnowledgeDisconnected,
  type AgentdHostedKnowledgeDisconnectInput,
  type AgentdHostedKnowledgeErrorReason,
  type AgentdHostedKnowledgePreview,
  type AgentdHostedKnowledgePreviewInput,
  type AgentdHostedKnowledgeStatus,
} from "@t3tools/contracts/agentdHostedKnowledge";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { AgentdBridge } from "./AgentdBridge.ts";
import { isServiceUrl } from "./agentdCommands.ts";
import { acceptedEula } from "./agentdJson.ts";

// The hosted knowledge base is LibraOS Engine's: `cloud connect` uploads its ledger with Engine's
// own key file, doctor's cloud-knowledge line says how it stands. Nothing here is kept, and the
// key is never read here, so it cannot reach a prompt, a log or a thread.

export class HostedKnowledgeService extends Context.Service<
  HostedKnowledgeService,
  {
    /** How Engine holds it now. */
    readonly status: Effect.Effect<AgentdHostedKnowledgeStatus, AgentdHostedKnowledgeError>;
    /** What turning it on would upload; nothing is written or sent. */
    readonly preview: (
      input: AgentdHostedKnowledgePreviewInput,
    ) => Effect.Effect<AgentdHostedKnowledgePreview, AgentdHostedKnowledgeError>;
    /** Turns it on and uploads; only after the person confirmed the preview of this address. */
    readonly connect: (
      input: AgentdHostedKnowledgeConnectInput,
    ) => Effect.Effect<AgentdHostedKnowledgeConnected, AgentdHostedKnowledgeError>;
    /** Turns it off, keeping or deleting the uploaded copy. */
    readonly disconnect: (
      input: AgentdHostedKnowledgeDisconnectInput,
    ) => Effect.Effect<AgentdHostedKnowledgeDisconnected, AgentdHostedKnowledgeError>;
  }
>()("t3/agentd/HostedKnowledge/HostedKnowledgeService") {}

const fail = (
  reason: AgentdHostedKnowledgeErrorReason,
  message: string,
  scope?: string,
): AgentdHostedKnowledgeError =>
  new AgentdHostedKnowledgeError({ reason, message, ...(scope === undefined ? {} : { scope }) });

/**
 * The scope a `missing_scope` refusal names (libraos/cloud#596), read from the code and the
 * scope, never from the wording around them; the knowledge base's own when none is named.
 */
export function missingScope(text: string): string | null {
  const at = text.search(/\bmissing_scope\b/);
  if (at < 0) return null;
  const after = text.slice(at + "missing_scope".length);
  return (
    /"scope"\s*:\s*"([a-z][a-z_-]*)"/i.exec(after)?.[1] ??
    /\bscope[\s:=]+["']?([a-z][a-z_-]*)/i.exec(after)?.[1] ??
    /\b(models|workers|knowledge)\b/i.exec(after)?.[1]?.toLowerCase() ??
    "knowledge"
  );
}

const WORKING =
  /^(\S+) is reachable and its search answers: collection (\S+) has (\d+) documents by the server's record \(([^)]*)\)/;

/** The row's state from one `doctor --json`. */
function knowledgeStatus(doctor: AgentdDoctorJson): AgentdHostedKnowledgeStatus {
  const off = { state: "unavailable", connected: false } as const;
  if (doctor.set_up === false) return { ...off, reason: "notSetUp" };
  if (acceptedEula(doctor) === false) return { ...off, reason: "eulaNotAccepted" };
  const check = doctor.checks.find((candidate) => candidate.id === "cloud-knowledge");
  if (check === undefined) return { ...off, reason: "engineTooOld" };
  const detail = check.detail?.trim() ?? "";
  if (/^unknown until\b/.test(detail)) return { ...off, reason: "notSetUp", message: detail };
  const runtime = doctor.checks.find((candidate) => candidate.id === "runtime")?.detail ?? "";
  const runtimeConfigured = runtime !== "" && !/^(?:none configured|unknown until)\b/.test(runtime);
  if (/^not connected\b/.test(detail)) {
    return runtimeConfigured
      ? { ...off, reason: "runtimeConfigured" }
      : { state: "off", connected: false };
  }
  const named = /^(https?:\/\/\S+)\s/.exec(detail)?.[1];
  const on = { connected: true, ...(named === undefined ? {} : { url: named }) } as const;
  if (/\bis connected but not used\b/.test(detail)) {
    return { ...on, state: "unavailable", reason: "runtimeConfigured" };
  }
  const working = check.status === "pass" ? WORKING.exec(detail) : null;
  if (working !== null) {
    return {
      ...on,
      state: "on",
      collection: working[2] ?? "",
      documents: Number(working[3]),
      size: working[4] ?? "",
    };
  }
  const scope = missingScope(detail);
  if (scope !== null) return { ...on, state: "unavailable", reason: "missingScope", scope };
  return { ...on, state: "unavailable", reason: "notUsable", message: detail };
}

/** Engine's own error line: a failed connect prints its preview on stderr before it. */
function engineErrorLine(said: string): string {
  const lines = said
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const error = lines.findLast((line) => line.startsWith("error:"));
  if (error !== undefined) return error.replace(/^error:\s*/, "");
  const eula = lines.find((line) => /\bneeds a terminal to accept the EULA\b/.test(line));
  return eula ?? lines.at(-1) ?? said.trim();
}

const NOT_SET_UP = "Set up LibraOS Engine on this computer first.";

/** One of Engine's refusals as the reason the row shows. */
function engineFailure(error: AgentdError): AgentdHostedKnowledgeError {
  if (error._tag === "AgentdNotFoundError" || error.notSetUp) {
    return fail("notSetUp", NOT_SET_UP);
  }
  const line = engineErrorLine(error.message);
  if (/\b(?:accept|accepted) the EULA\b|\bEULA is not accepted\b/i.test(error.message)) {
    return fail("eulaNotAccepted", line);
  }
  const scope = missingScope(line);
  if (scope !== null) return fail("missingScope", line, scope);
  if (/\bneeds --url\b/.test(line)) return fail("needsAddress", line);
  if (/\bunknown command\b|\bflag provided but not defined\b/i.test(line)) {
    return fail("engineTooOld", line);
  }
  if (/\bkey_file \S+ (?:is missing|cannot be read)\b/.test(line)) return fail("noKey", line);
  if (/\bHTTP 401\b/.test(line)) return fail("keyRefused", line);
  return fail("failed", line);
}

const Plan = Schema.Struct({
  url: Schema.String,
  key_file: Schema.String,
  collection: Schema.String,
  documents: Schema.Number,
  bytes: Schema.Number,
  counts: Schema.Record(Schema.String, Schema.Number),
});
const Connected = Schema.Struct({
  connected: Schema.optionalKey(Schema.Boolean),
  uploaded: Schema.optionalKey(Schema.Number),
  failed: Schema.optionalKey(Schema.Number),
  note: Schema.optionalKey(Schema.String),
});
const Disconnected = Schema.Struct({ deleted: Schema.optionalKey(Schema.Boolean) });

const decode = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) => {
  const read = Schema.decodeUnknownEffect(Schema.fromJsonString(schema));
  return (stdout: string) =>
    read(stdout).pipe(
      Effect.mapError(() =>
        fail("failed", "LibraOS Engine answered with JSON this app cannot read."),
      ),
    );
};
const decodePlan = decode(Plan);
const decodeConnected = decode(Connected);
const decodeDisconnected = decode(Disconnected);

const address = (value: string | undefined) => {
  if (value === undefined) return Effect.succeed(null);
  const url = value.trim().replace(/\/+$/, "");
  return isServiceUrl(url)
    ? Effect.succeed(url)
    : Effect.fail(fail("invalidAddress", "The workspace address must start with https://."));
};

/** What stops the switch before Engine is asked to count or upload anything. */
const refusal = (status: AgentdHostedKnowledgeStatus): AgentdHostedKnowledgeError | null => {
  switch (status.reason) {
    case "notSetUp":
      return fail("notSetUp", status.message ?? NOT_SET_UP);
    case "eulaNotAccepted":
      return fail("eulaNotAccepted", "LibraOS Engine's End User Agreement is not accepted here.");
    case "engineTooOld":
      return fail("engineTooOld", "This LibraOS Engine cannot turn on the hosted knowledge base.");
    case "runtimeConfigured":
      return fail(
        "runtimeConfigured",
        "A local Runtime is configured: LibraOS Engine uses it and uploads nothing.",
      );
    default:
      return null;
  }
};

export const make = Effect.fn("HostedKnowledge.make")(function* () {
  const bridge = yield* AgentdBridge;

  const status = bridge.doctor.pipe(
    Effect.map(knowledgeStatus),
    Effect.catch((error) =>
      error._tag === "AgentdNotFoundError" || error.notSetUp
        ? Effect.succeed<AgentdHostedKnowledgeStatus>({
            state: "unavailable",
            connected: false,
            reason: "notSetUp",
          })
        : Effect.fail(engineFailure(error)),
    ),
    Effect.withSpan("HostedKnowledge.status"),
  );

  const preview = Effect.fn("HostedKnowledge.preview")(function* (
    input: AgentdHostedKnowledgePreviewInput,
  ) {
    const url = yield* address(input.url);
    const refused = refusal(yield* status);
    if (refused !== null) return yield* refused;
    const plan = yield* bridge
      .knowledgeConnect(url, true)
      .pipe(Effect.mapError(engineFailure), Effect.flatMap(decodePlan));
    const count = (kind: string) => plan.counts[kind] ?? 0;
    return {
      url: plan.url,
      collection: plan.collection,
      documents: plan.documents,
      bytes: plan.bytes,
      counts: {
        pullRequests: count("pr"),
        issues: count("issue"),
        testRuns: count("run"),
        handoffs: count("handoff"),
        sessions: count("session"),
      },
      keyFile: plan.key_file,
    } satisfies AgentdHostedKnowledgePreview;
  });

  const connect = Effect.fn("HostedKnowledge.connect")(function* (
    input: AgentdHostedKnowledgeConnectInput,
  ) {
    const url = yield* address(input.url);
    if (url === null) return yield* fail("needsAddress", "No workspace address was confirmed.");
    const done = yield* bridge
      .knowledgeConnect(url, false)
      .pipe(Effect.mapError(engineFailure), Effect.flatMap(decodeConnected));
    return {
      uploaded: done.uploaded ?? 0,
      failed: done.failed ?? 0,
      ...(done.note === undefined ? {} : { note: done.note }),
    } satisfies AgentdHostedKnowledgeConnected;
  });

  const disconnect = Effect.fn("HostedKnowledge.disconnect")(function* (
    input: AgentdHostedKnowledgeDisconnectInput,
  ) {
    const said = yield* bridge.knowledgeDisconnect(input.deleteCopy).pipe(
      Effect.map((stdout) => ({ stdout })),
      Effect.catch((error) =>
        error._tag === "AgentdCommandError" &&
        /\bnothing to disconnect\b/.test(engineErrorLine(error.message))
          ? Effect.succeed({ stdout: '{"deleted":false}' })
          : Effect.fail(engineFailure(error)),
      ),
    );
    const done = yield* decodeDisconnected(said.stdout);
    return { deleted: done.deleted === true } satisfies AgentdHostedKnowledgeDisconnected;
  });

  return HostedKnowledgeService.of({ status, preview, connect, disconnect });
});

export const layer = Layer.effect(HostedKnowledgeService, make());

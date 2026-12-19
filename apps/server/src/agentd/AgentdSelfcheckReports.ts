import {
  AgentdCommandError,
  type AgentdError,
  type AgentdSelfcheck,
  type AgentdSelfcheckSendInput,
  type AgentdSelfcheckSent,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isDoNotTrackSet } from "@t3tools/shared/otelEnvironment";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import { AgentdBridge } from "./AgentdBridge.ts";
import { readSelfcheckReport, recentSends, reportsLeftToday } from "./localSelfcheck.ts";

// The local self-check as the clients see it: the server reads the person's switch and
// DO_NOT_TRACK itself, and keeps the times reports were sent beside its own state, out of the
// settings a client may patch, so the daily cap holds whatever a client asks.

export class AgentdSelfcheckReports extends Context.Service<
  AgentdSelfcheckReports,
  {
    readonly view: Effect.Effect<AgentdSelfcheck, AgentdError>;
    readonly send: (
      input: AgentdSelfcheckSendInput,
    ) => Effect.Effect<AgentdSelfcheckSent, AgentdError>;
  }
>()("t3/agentd/AgentdSelfcheckReports") {}

const SentAt = Schema.fromJsonString(Schema.Array(Schema.Number));
const decodeSentAt = Schema.decodeUnknownEffect(SentAt);
const encodeSentAt = Schema.encodeEffect(SentAt);

const commandError = (message: string) => new AgentdCommandError({ message, notSetUp: false });

export const SENT_FILE = "agentd-selfcheck-sent.json";

export const make = Effect.fn("AgentdSelfcheckReports.make")(function* () {
  const bridge = yield* AgentdBridge;
  const settings = yield* ServerSettings.ServerSettingsService;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const env = yield* HostProcess.Environment;
  const sentPath = pathService.join(config.stateDir, SENT_FILE);
  const lock = yield* Semaphore.make(1);

  const state = Effect.gen(function* () {
    if (isDoNotTrackSet(env)) return "doNotTrack" as const;
    const on = yield* settings.getSettings.pipe(
      Effect.map((s) => s.agentdSelfcheck),
      Effect.mapError(() => commandError("The self-check setting could not be read.")),
    );
    return on ? ("on" as const) : ("off" as const);
  });

  // A record that is there but unreadable refuses a send rather than resetting the cap.
  const readSent = fs.exists(sentPath).pipe(
    Effect.orElseSucceed(() => false),
    Effect.flatMap((exists) =>
      exists ? fs.readFileString(sentPath).pipe(Effect.flatMap(decodeSentAt)) : Effect.succeed([]),
    ),
    Effect.mapError(() =>
      commandError("The self-check's record of sent reports could not be read."),
    ),
  );

  const view: AgentdSelfcheckReports["Service"]["view"] = Effect.gen(function* () {
    const current = yield* state;
    const now = yield* Clock.currentTimeMillis;
    const left = yield* readSent.pipe(
      Effect.map((sent) => reportsLeftToday(sent, now)),
      Effect.orElseSucceed(() => 0),
    );
    const empty = { since: null, until: null, problems: [], report: null, reportsLeftToday: left };
    if (current !== "on") return { ...empty, state: current };
    const result = yield* bridge.localSelfcheck(config.logsDir, true);
    if (result === null) return { ...empty, state: "doNotTrack" as const };
    return {
      state: current,
      since: result.summary.since,
      until: result.summary.until,
      problems: result.summary.problems,
      report: result.report,
      reportsLeftToday: left,
    };
  }).pipe(Effect.withSpan("AgentdSelfcheckReports.view"));

  const send = Effect.fn("AgentdSelfcheckReports.send")(function* (
    input: AgentdSelfcheckSendInput,
  ) {
    return yield* lock.withPermit(
      Effect.gen(function* () {
        const current = yield* state;
        if (current === "doNotTrack") {
          return yield* commandError("DO_NOT_TRACK is set, so no self-check report is sent.");
        }
        if (current === "off") return yield* commandError("Turn on the self-check first.");
        if (readSelfcheckReport(input.report) === null) {
          return yield* commandError("That is not a self-check report this app wrote.");
        }
        const now = yield* Clock.currentTimeMillis;
        const recent = recentSends(yield* readSent, now);
        if (reportsLeftToday(recent, now) === 0) {
          return yield* commandError("This machine has sent its self-check reports for today.");
        }
        // Counted before it is sent: a send that fails may still have arrived, so a retry
        // cannot pass the cap.
        const sent = [...recent, now];
        // Atomic: a torn record would be unreadable and refuse every later send.
        yield* encodeSentAt(sent).pipe(
          Effect.flatMap((contents) => writeFileStringAtomically({ filePath: sentPath, contents })),
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
          Effect.mapError(() =>
            commandError("The self-check's record of sent reports could not be saved."),
          ),
        );
        yield* bridge.sendSelfcheckReport(input.report);
        return { reportsLeftToday: reportsLeftToday(sent, now) };
      }),
    );
  });

  return AgentdSelfcheckReports.of({ view, send });
});

export const layer = Layer.effect(AgentdSelfcheckReports, make());

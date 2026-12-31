import { AgentdCloudGitHubRefusal, type AgentdCloudSetup } from "@t3tools/contracts/agentd";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { LibraosCloudRouteSetting } from "@t3tools/contracts/libraosGateway";
import { DEFAULT_AGENTD_BUDGET } from "@t3tools/contracts/settings";
import {
  parallelWorkNote,
  runTasksOnInstructions,
} from "@t3tools/provider-core/server/orchestrationInstructions";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as LibraosGateway from "../gateway/LibraosGateway.ts";
import * as ServerSettings from "../serverSettings.ts";
import { AgentdBridge } from "./AgentdBridge.ts";

// Run tasks on, as a chat agent's turn applies it: Cloud Workers first in a GitHub checkout hands
// code changes to a worker; This machine only says how to answer a request for workers or parallel
// work. Read again each turn, so a changed setting holds from the next message.

const ACCOUNT_TTL_MS = Duration.toMillis(Duration.seconds(30));
const READ_TIMEOUT = Duration.seconds(20);
const GITHUB_TIMEOUT = Duration.seconds(5);

const isGitHubRefusal = Schema.is(AgentdCloudGitHubRefusal);

export interface HandoffRuleInput {
  /** Engine places tasks itself (`--where`). */
  readonly routing: boolean;
  /** The setting in the route block Engine reads with its own Cloud Workers key. */
  readonly engineSetting: LibraosCloudRouteSetting | null | undefined;
  /**
   * The LibraOS sign-in's setting; unknown when Next isn't signed in or the read failed.
   * missing_scope: the signed-in key may not read it, so its setting cannot be known.
   */
  readonly signedInSetting: SignedInSetting | null | undefined;
  /** The thread's checkout has a GitHub origin. */
  readonly githubOrigin: boolean;
  /** Cloud Workers can reach the repository on GitHub; null while unknown. */
  readonly githubReady: boolean | null;
}

export type SignedInSetting = LibraosCloudRouteSetting | "missing_scope";

/**
 * Cloud only when both accounts allow it and Cloud Workers can reach the checkout on GitHub: This
 * machine from either wins, and so does a signed-in key that may not read its setting. A GitHub
 * connection that couldn't be read doesn't hold a task back: Engine checks it again.
 */
export function handoffRuleMode(input: HandoffRuleInput): "cloud" | "local" {
  return input.routing &&
    input.engineSetting === "auto" &&
    input.signedInSetting !== "local" &&
    input.signedInSetting !== "missing_scope" &&
    input.githubOrigin &&
    input.githubReady !== false
    ? "cloud"
    : "local";
}

export function handoffRuleInput(
  setup: Pick<AgentdCloudSetup, "routing" | "routeSetting" | "project" | "checkoutUnknown"> | null,
  signedInSetting: SignedInSetting | null | undefined,
  githubReady: boolean | null,
): HandoffRuleInput {
  return {
    routing: setup?.routing === true,
    engineSetting: setup?.routeSetting,
    signedInSetting,
    githubOrigin:
      setup !== null && setup.checkoutUnknown !== true && typeof setup.project === "string",
    githubReady,
  };
}

export class CloudHandoffRule extends Context.Service<
  CloudHandoffRule,
  {
    /** The note a turn's text carries, or undefined where Engine didn't answer. */
    readonly forTurn: (input: {
      readonly threadId: ThreadId;
      readonly cwd: string | null;
      /** The thread had turns before this one. */
      readonly continued?: boolean;
    }) => Effect.Effect<string | undefined>;
  }
>()("t3/agentd/cloudHandoffRule") {}

const make = Effect.gen(function* () {
  const bridge = yield* AgentdBridge;
  const settings = yield* ServerSettings.ServerSettingsService;
  const gateway = yield* Effect.serviceOption(LibraosGateway.LibraosGateway);
  const accounts = new Map<
    string,
    { readonly at: number; readonly setup: AgentdCloudSetup | null }
  >();
  const connections = new Map<string, { readonly at: number; readonly ready: boolean | null }>();
  let signedIn: {
    readonly at: number;
    readonly revision: number;
    readonly setting: SignedInSetting | null;
  } | null = null;
  // The last mode each thread was told, so a switch back to This machine is said once.
  const told = new Map<ThreadId, "cloud" | "local">();

  const account = Effect.fn("CloudHandoffRule.account")(function* (cwd: string) {
    const now = yield* Clock.currentTimeMillis;
    const cached = accounts.get(cwd);
    if (cached !== undefined && now - cached.at < ACCOUNT_TTL_MS) return cached.setup;
    const setup = yield* bridge.cloudSetup({ cwd, includeBalance: true }).pipe(
      Effect.timeout(READ_TIMEOUT),
      Effect.orElseSucceed(() => null),
    );
    accounts.set(cwd, { at: now, setup });
    return setup;
  });

  const githubReady = Effect.fn("CloudHandoffRule.githubReady")(function* (cwd: string) {
    const now = yield* Clock.currentTimeMillis;
    const cached = connections.get(cwd);
    if (cached !== undefined && now - cached.at < ACCOUNT_TTL_MS) return cached.ready;
    const ready = yield* bridge.cloudGitHubCheck({ cwd }).pipe(
      Effect.timeout(GITHUB_TIMEOUT),
      Effect.map(({ state }) => (state === "unsupported" ? null : !isGitHubRefusal(state))),
      Effect.orElseSucceed(() => null),
    );
    connections.set(cwd, { at: now, ready });
    return ready;
  });

  const signedInSetting = Effect.fn("CloudHandoffRule.signedInSetting")(function* () {
    if (Option.isNone(gateway)) return null;
    const now = yield* Clock.currentTimeMillis;
    // A key connected, replaced or signed out since is read at once; the same key waits the TTL.
    const revision = yield* gateway.value.keyRevision;
    if (signedIn !== null && signedIn.revision === revision && now - signedIn.at < ACCOUNT_TTL_MS)
      return signedIn.setting;
    const setting: SignedInSetting | null = yield* gateway.value.credits.pipe(
      Effect.timeout(READ_TIMEOUT),
      Effect.map((credits) => credits?.route?.setting ?? null),
      Effect.catch((error) =>
        Effect.succeed(
          "reason" in error && error.reason === "missing_scope" ? ("missing_scope" as const) : null,
        ),
      ),
    );
    signedIn = { at: now, revision, setting };
    return setting;
  });

  const forTurn: CloudHandoffRule["Service"]["forTurn"] = Effect.fn("CloudHandoffRule.forTurn")(
    function* ({ threadId, cwd, continued = false }) {
      const setup = cwd === null ? null : yield* account(cwd);
      const setting = cwd === null ? null : yield* signedInSetting();
      const route = handoffRuleInput(setup, setting, null);
      const github =
        cwd !== null && setup?.githubAvailable === true && handoffRuleMode(route) === "cloud"
          ? yield* githubReady(cwd)
          : null;
      const mode = handoffRuleMode({ ...route, githubReady: github });
      // Before a restart it may have been told cloud: once more is harmless, a stale rule is not.
      const before =
        told.get(threadId) ?? (continued && setup?.routing === true ? "cloud" : undefined);
      // An account that could not be read says nothing of the mode: the next turn asks again.
      if (setup !== null || told.has(threadId)) told.set(threadId, mode);
      const budget = yield* settings.getSettings.pipe(
        Effect.map((value) => value.agentdDefaultBudget),
        Effect.orElseSucceed(() => DEFAULT_AGENTD_BUDGET),
      );
      // Only where Engine answered: without it there are no workers to plan for.
      const note = setup === null ? undefined : parallelWorkNote(budget);
      // A resumed provider thread can remember a cloud instruction from before Next restarted.
      if (setting === "missing_scope" || (before === "cloud" && mode === "local"))
        return [runTasksOnInstructions({ mode: "local-again" }), note]
          .filter((part) => part !== undefined)
          .join("\n");
      if (mode === "local" || cwd === null) return note;
      const worker = yield* bridge.defaultWorker;
      return runTasksOnInstructions({
        mode: "cloud",
        cwd,
        budget,
        worker: worker === "claude" || worker === "codex" ? worker : null,
      });
    },
    // A failed read keeps today's text: the turn never waits on it or fails for it.
    (effect) => effect.pipe(Effect.orElseSucceed(() => undefined)),
  );

  return { forTurn } satisfies CloudHandoffRule["Service"];
});

export const layer = Layer.effect(CloudHandoffRule, make);

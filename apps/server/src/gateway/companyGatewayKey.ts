import {
  type AgentdError,
  type AgentdWorkspaceDefaults,
  type AgentdWorkspaceGatewayKey,
  type AgentdWorkspaceGatewayKeyInput,
  type LibraosCompanyGateway,
  libraosGatewayOrigin,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { gatewayOriginOf } from "../agentd/agentdWorkspaces.ts";
import type { DeviceAccount } from "./deviceSignIn.ts";
import type { CompanyKeyAnswer, CompanyKeySaid, CompanyWorkspaceLimits } from "./gatewayCredits.ts";

// The company gateway's key for the signed-in person (core#2155), set in LibraOS Engine so their
// workspaces open on that gateway with nothing to paste. It lives 24 hours and is renewed here.
// Engine keeps the key; this file says only which one it was, since Engine doesn't say who set a
// key, and one the person set is theirs.

const Account = Schema.Struct({
  email: Schema.String,
  workspace: Schema.String,
  tenantId: Schema.optionalKey(Schema.String),
});
const OurKey = Schema.Struct({
  /** setting: a new key is wanted, and Engine may hold it already; set: Engine took it. */
  state: Schema.Literals(["setting", "set"]),
  origin: Schema.String,
  keyId: Schema.String,
  /** By this computer's clock. */
  endsAt: Schema.Finite,
  account: Account,
});
type OurKey = typeof OurKey.Type;
/** left: the person set or cleared the gateway in Settings, so none is set until they sign in. */
const CompanyKeyRecord = Schema.Union([
  OurKey,
  Schema.Struct({ state: Schema.Literal("left"), account: Account }),
]);
type CompanyKeyRecord = typeof CompanyKeyRecord.Type;
const RecordJson = Schema.fromJsonString(CompanyKeyRecord);
const decodeRecord = Schema.decodeUnknownOption(RecordJson);
const encodeRecord = Schema.encodeSync(RecordJson);

export const companyKeyFile = (path: Path.Path, stateDir: string) =>
  path.join(stateDir, "agentd", "company-gateway.json");

/** A credits read's word on the key, and the connected LibraOS key it was read with. */
export interface CompanyKeySeen {
  readonly said: CompanyKeySaid;
  readonly revision: number;
}

/**
 * This computer's own LibraOS sign-in: `ready` for the connected account's key, `wait` while a
 * sign-in is still being kept, `other` when there is none or it is another account's.
 */
export type CompanySignIn = "ready" | "wait" | "other";

// Half of a key's 24 hours.
const RENEW_BEFORE = Duration.toMillis("12 hours");
// Console is asked this long after an answer at the soonest, whatever a wrong clock makes of it.
const ASK_AGAIN = Duration.toMillis("1 hour");
const REFUSED_AGAIN = Duration.toMillis("10 minutes");
const RETRY_FIRST = Duration.toMillis("5 seconds");
// Looks are a minute apart, unless the computer slept.
const SLEPT = Duration.toMillis("5 minutes");

/** What is known of the connected account's key since the server started or it was connected. */
const nothingKnown = (revision: number) => ({
  revision,
  said: null as CompanyKeySaid | null,
  /** Engine was seen to hold the recorded key. */
  confirmed: false,
  /** Console was asked for it since the start, or since the computer woke. */
  checked: false,
  /** Engine holds a key of the person's. */
  personal: false,
  /** Console has no key for the person now. */
  refused: false,
  problem: null as string | null,
  /** Console's newest key until Engine takes it: asking again would only end it. */
  issued: null as Extract<CompanyKeyAnswer, { readonly kind: "issued" }> | null,
  askAt: 0,
  failures: 0,
});

// By Console's id when it is known, as it words an account's name in more than one way. An account
// switched to has none here, so it never passes for the one that was signed in to.
const sameAccount = (a: DeviceAccount, b: DeviceAccount) =>
  a.email.toLowerCase() === b.email.toLowerCase() &&
  a.tenantId === b.tenantId &&
  (a.tenantId !== undefined || a.workspace === b.workspace);

const accountOf = ({ email, workspace, tenantId }: DeviceAccount): DeviceAccount => ({
  email,
  workspace,
  ...(tenantId === undefined ? {} : { tenantId }),
});

export const makeCompanyGatewayKey = Effect.fn("CompanyGatewayKey.make")(function* <E>(deps: {
  readonly file: string;
  /** The account connected now, null when signed out or on a pasted key. */
  readonly account: Effect.Effect<DeviceAccount | null, E>;
  readonly revision: Effect.Effect<number>;
  readonly defaults: Effect.Effect<AgentdWorkspaceDefaults, AgentdError>;
  readonly change: (
    input: AgentdWorkspaceGatewayKeyInput,
  ) => Effect.Effect<AgentdWorkspaceGatewayKey, AgentdError>;
  readonly signIn: Effect.Effect<CompanySignIn>;
  /** A key id renews that key; null asks for a new one, which ends the one before it. */
  readonly ask: (renew: string | null) => Effect.Effect<CompanyKeyAnswer>;
  /** Engine took a new key; it goes nowhere but to its own gateway. */
  readonly given: (origin: string, key: string) => Effect.Effect<void>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // Every call to Engine and Console for the key, and the person's own in Settings, one at a time.
  const lock = yield* Semaphore.make(1);
  let known = nothingKnown(-1);
  let lastLook = yield* Clock.currentTimeMillis;

  const read = fs.readFileString(deps.file).pipe(
    Effect.map((text) => Option.getOrNull(decodeRecord(text))),
    Effect.orElseSucceed(() => null),
  );
  const write = Effect.fn("CompanyGatewayKey.write")(function* (record: CompanyKeyRecord) {
    yield* fs.makeDirectory(path.dirname(deps.file), { recursive: true });
    yield* fs.writeFileString(`${deps.file}.tmp`, encodeRecord(record), { mode: 0o600 });
    yield* fs.rename(`${deps.file}.tmp`, deps.file);
  });
  const forget = Effect.suspend(() => {
    known.confirmed = false;
    return fs.remove(deps.file, { force: true });
  });

  /**
   * The gateway Engine holds a key for, null while it doesn't answer. LibraOS's own is no such
   * gateway: signing in here gave Engine that key for models (`init --model-key`).
   */
  const held = deps.defaults.pipe(
    Effect.map((defaults) => {
      if (defaults.state !== "read") return null;
      const { provider, gateway } = defaults;
      const origin =
        provider === "cloud" || gateway === null ? null : (gatewayOriginOf(gateway) ?? gateway);
      return {
        cloud: provider === "cloud",
        origin: origin === libraosGatewayOrigin() ? null : origin,
      };
    }),
    Effect.orElseSucceed(() => null),
  );

  const change = (input: AgentdWorkspaceGatewayKeyInput) =>
    deps.change(input).pipe(
      Effect.map((result) => (result.kind === "done" ? null : result.error.message)),
      Effect.orElseSucceed(() => "LibraOS Engine didn’t answer."),
      Effect.tap((reason) =>
        reason === null
          ? Effect.void
          : Effect.logInfo("LibraOS Gateway: LibraOS Engine didn't take the company gateway", {
              action: input.action,
              reason,
            }),
      ),
    );

  /** Takes the recorded key out of Engine, if it is still there; false when that has to wait. */
  const remove = Effect.fn("CompanyGatewayKey.remove")(function* (record: OurKey) {
    const holds = yield* held;
    if (holds === null) return false;
    if (holds.origin === record.origin) {
      if ((yield* change({ action: "clear" })) !== null) return false;
    } else if (holds.cloud) {
      // Told to open on LibraOS Cloud, Engine names no gateway it holds a key for. It refuses to
      // clear one that `credential set` didn't write.
      yield* change({ action: "clear" });
    }
    yield* forget;
    return true;
  });

  const ask = Effect.fn("CompanyGatewayKey.ask")(function* (renew: string | null) {
    const answer = yield* deps.ask(renew);
    const now = yield* Clock.currentTimeMillis;
    known.refused = answer.kind === "none";
    if (answer.kind === "failed") {
      const wait = Math.min(RETRY_FIRST * 2 ** known.failures, REFUSED_AGAIN);
      known.failures += 1;
      known.askAt = now + Math.max(wait, answer.retryAfter);
    } else {
      known.failures = 0;
      known.askAt = now + (answer.kind === "none" ? REFUSED_AGAIN : ASK_AGAIN);
    }
    return answer;
  });

  const follow = Effect.fn("CompanyGatewayKey.follow")(function* (seen: CompanyKeySeen | null) {
    const revision = yield* deps.revision;
    if (known.revision !== revision) known = nothingKnown(revision);
    const account = yield* deps.account;
    const record = yield* read;
    let ours = record?.state === "left" ? null : record;
    if (ours !== null && (account === null || !sameAccount(ours.account, account))) {
      if (!(yield* remove(ours))) return;
      ours = null;
    }
    if (account === null) return;
    if (seen?.revision === revision) known.said = seen.said;
    if (known.said === "none") {
      if (ours !== null) yield* remove(ours);
      return;
    }
    if (record?.state === "left" && sameAccount(record.account, account)) return;
    if (ours === null && (known.said === null || known.said === "unissued")) return;
    if (known.personal) return;

    const now = yield* Clock.currentTimeMillis;
    const due = ours?.state === "set" && (!known.checked || now >= ours.endsAt - RENEW_BEFORE);
    if (ours?.state === "set" && !due && known.confirmed) return;
    if ((yield* deps.signIn) !== "ready") return;
    let mayAsk = now >= known.askAt;

    let wanted = ours?.state !== "set";
    if (ours !== null && due && mayAsk) {
      const answer = yield* ask(ours.keyId);
      if (answer.kind === "none") return void (yield* remove(ours));
      if (answer.kind === "renewed") {
        known.checked = true;
        yield* write({ ...ours, endsAt: answer.endsAt });
        // Less than half again: it is at its longest life, so a new one while this one works.
        wanted = answer.endsAt - now < RENEW_BEFORE;
      } else if (answer.kind === "ended") {
        wanted = true;
        yield* write({ ...ours, state: "setting" });
      } else mayAsk = false;
    }

    if (wanted ? known.issued === null && !mayAsk : known.confirmed) return;
    const holds = yield* held;
    if (holds === null) return;
    if (holds.origin !== null && holds.origin !== ours?.origin) {
      known.personal = true;
      if (ours !== null) yield* forget;
      return;
    }
    if (!wanted && holds.origin !== null) {
      known.confirmed = true;
      return;
    }

    if (known.issued === null || now >= known.issued.endsAt - RENEW_BEFORE) {
      known.issued = null;
      if (!mayAsk) return;
      const answer = yield* ask(null);
      if (answer.kind === "none" && ours !== null) yield* remove(ours);
      if (answer.kind !== "issued") return;
      known.issued = answer;
    }
    const { keyId, origin, key, endsAt } = known.issued;
    if (ours !== null && ours.origin !== origin && !(yield* remove(ours))) return;
    const next = { origin, keyId, endsAt, account: accountOf(account) };
    // Before Engine has it: a stop in between must not leave a key that reads as the person's.
    yield* write({ ...next, state: "setting" });
    known.problem = yield* change({ action: "set", url: origin, key });
    if (known.problem !== null) return;
    yield* write({ ...next, state: "set" });
    known.issued = null;
    known.confirmed = known.checked = true;
    yield* deps.given(origin, key);
  });

  const followed = (seen: CompanyKeySeen | null) =>
    follow(seen).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("LibraOS Gateway: could not follow the company gateway's key", {
          cause,
        }),
      ),
    );

  return {
    /** True while a key set here is recorded, so a start knows to look after it. */
    recorded: read.pipe(Effect.map((record) => record !== null && record.state !== "left")),
    /**
     * Brings Engine's key in line with the account, and with `seen` when a credits read gave one:
     * set, renewed or removed. What Engine or Console can't be asked now waits for the next call.
     */
    follow: (seen: CompanyKeySeen | null) => followed(seen).pipe(lock.withPermits(1)),
    /** Called once a minute: the first one after a sleep renews the key whatever time it has. */
    look: Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (now - lastLook > SLEPT) {
        known.checked = false;
        known.askAt = 0;
      }
      lastLook = now;
      yield* followed(null);
    }).pipe(lock.withPermits(1)),
    /** A new sign-in: a gateway the person had set aside is set again. */
    signedIn: read.pipe(
      Effect.flatMap((record) => (record?.state === "left" ? forget : Effect.void)),
      Effect.tap(() => Effect.sync(() => void (known = nothingKnown(-1)))),
      Effect.ignore,
      lock.withPermits(1),
    ),
    /** The person's own set or clear in Settings: once Engine takes it, ours is forgotten. */
    byPerson: Effect.fn("CompanyGatewayKey.byPerson")(function* (
      input: AgentdWorkspaceGatewayKeyInput,
    ) {
      const before = yield* read;
      const current = known.revision === (yield* deps.revision);
      const issues = current && known.said !== null && typeof known.said !== "string";
      const account =
        (yield* deps.account.pipe(Effect.orElseSucceed(() => null))) ?? before?.account;
      if (account === undefined || (before === null && !issues)) return yield* deps.change(input);
      // First, so a stop in between can never have their key taken for ours.
      yield* write({ state: "left", account: accountOf(account) }).pipe(
        Effect.ignore({ log: true }),
      );
      const restore = (before === null ? forget : write(before)).pipe(Effect.ignore({ log: true }));
      return yield* deps.change(input).pipe(
        Effect.tap((result) =>
          result.kind === "done" ? Effect.sync(() => void (known.issued = null)) : restore,
        ),
        Effect.onError(() => restore),
      );
    }, lock.withPermits(1)),
    /** Where the key stands here, for the credits answer; nothing when none is to be set. */
    setUp: Effect.fn("CompanyGatewayKey.setUp")(function* (
      workspaceLimits: CompanyWorkspaceLimits,
    ): Effect.fn.Return<Pick<LibraosCompanyGateway, "setUp" | "workspaceLimits">> {
      const { personal, refused, problem } =
        known.revision === (yield* deps.revision) ? known : nothingKnown(-1);
      if (refused) return {};
      const account = yield* deps.account.pipe(Effect.orElseSucceed(() => null));
      const record = yield* read;
      const mine =
        record !== null && account !== null && sameAccount(record.account, account) ? record : null;
      if (mine?.state === "set" && (yield* Clock.currentTimeMillis) < mine.endsAt)
        return { setUp: "here", workspaceLimits };
      const signIn = yield* deps.signIn;
      if (signIn === "wait") return { setUp: "pending", workspaceLimits };
      if (signIn === "other" || mine?.state === "left" || personal) return {};
      return { setUp: problem === null ? "pending" : { problem }, workspaceLimits };
    }),
  };
});

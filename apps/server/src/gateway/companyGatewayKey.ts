import type {
  AgentdError,
  AgentdHeldGatewayKey,
  AgentdWorkspaceGatewayKey,
  AgentdWorkspaceGatewayKeyInput,
} from "@t3tools/contracts/agentd";
import { libraosGatewayOrigin } from "@t3tools/contracts/libraosGateway";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import type {
  AccountKey,
  GatewayChange,
  GatewayKeyChanged,
  GatewayKeyInput,
  HeldGatewayKey,
} from "../agentd/agentdWorkspaces.ts";
import type { DeviceAccount } from "./deviceSignIn.ts";
import type {
  CompanyKeyAnswer,
  CompanyKeySaid,
  CompanySetUp,
  CompanyWorkspaceLimits,
} from "./gatewayCredits.ts";

// The company gateway's key for the signed-in person (core#2155), set in LibraOS Engine so their
// workspaces open on that gateway with nothing to paste. It lives 24 hours and is renewed here.
// The file says only which key it was. It is cleared or replaced only on Engine's word that it still
// holds that one: any other is the person's, and may be their only copy.

const Account = Schema.Struct({
  email: Schema.String,
  workspace: Schema.String,
  tenantId: Schema.optionalKey(Schema.String),
});
const OurKey = Schema.Struct({
  /**
   * setting: Engine is being given it, and may hold it already; set: Engine took it; ended: Engine
   * took it, and a new one is wanted.
   */
  state: Schema.Literals(["setting", "set", "ended"]),
  /**
   * The id in Engine's settings history of the change that set the last key here; null when it
   * couldn't be told from another's.
   */
  change: Schema.NullOr(Schema.String),
  origin: Schema.String,
  keyId: Schema.String,
  /** By this computer's clock. */
  endsAt: Schema.Finite,
  account: Account,
});
type OurKey = typeof OurKey.Type;
/**
 * left: the person set or cleared the gateway in Settings, so none is set until they sign in or ask
 * for it there.
 */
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
// Looks are a minute apart at most, unless the computer slept.
const LOOK_EVERY = Duration.toMillis("1 minute");
const SLEPT = Duration.toMillis("5 minutes");

// Follows "LibraOS Engine couldn’t take your company gateway:".
const UNSAID =
  "it already holds a gateway key and doesn’t say who set it, so that key was kept. If it isn’t yours, run libraos-engine workspace credential clear in a terminal.";
const UNTOLD =
  "it holds a gateway key of your own, and doesn’t say whether a later one has taken its place. That key was kept. Choose Remove key in Settings → Workspaces first, then your company gateway.";
const NOT_SAVED =
  "Your choice couldn’t be saved on this computer, so nothing was changed. Check that its disk isn’t full, then try again.";

// The app says these in the person's language, by their codes.
const OTHER_SIGN_IN =
  "This computer’s LibraOS sign-in is for another team, which gets no key for this one.";
const NOT_SET = "Your company gateway couldn’t be set up now.";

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
  /**
   * That key, when it stands in the way without their yes to it; `untold` when Engine doesn't say
   * enough to tell it from a later one, so no yes can be for it.
   */
  kept: null as AgentdHeldGatewayKey | "untold" | null,
  /** Console has no key for the person now, by the last answer that said. */
  refused: false,
  /** How many times in a row Engine couldn't be asked or told something. */
  undone: 0,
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

const sameKey = (a: AgentdHeldGatewayKey, b: AgentdHeldGatewayKey) =>
  a.origin === b.origin && a.change === b.change;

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
  readonly held: Effect.Effect<HeldGatewayKey | null, AgentdError>;
  /** The last change of Engine's gateway; null when it doesn't say. */
  readonly changed: Effect.Effect<GatewayChange | null, AgentdError>;
  /** `account` marks the key as the sign-in's, set only while nothing has changed since its `last`. */
  readonly change: (
    input: GatewayKeyInput,
    account?: AccountKey,
  ) => Effect.Effect<GatewayKeyChanged, AgentdError>;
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
  /** The latest credits answer, until it is followed: one can come while another still is. */
  let heard: CompanyKeySeen | null = null;
  /**
   * The person's yes to the company's key, for the next look only: also in place of the key of their
   * own it names, when it names one. Any other key of theirs stays.
   */
  let agreed: "set" | AgentdHeldGatewayKey | null = null;
  /** Engine couldn't be asked or told something this time. */
  let busy = false;
  /** How long to wait before that is tried again. */
  const retries = yield* Queue.sliding<number>(1);

  const read = fs.readFileString(deps.file).pipe(
    Effect.map((text) => Option.getOrNull(decodeRecord(text))),
    Effect.orElseSucceed(() => null),
  );
  const write = Effect.fn("CompanyGatewayKey.write")(function* (record: CompanyKeyRecord) {
    const text = encodeRecord(record);
    yield* fs.makeDirectory(path.dirname(deps.file), { recursive: true });
    yield* fs.writeFileString(`${deps.file}.tmp`, text, { mode: 0o600 }).pipe(
      Effect.andThen(fs.rename(`${deps.file}.tmp`, deps.file)),
      // In place: the old record left there would claim a key that may be the person's by now. One
      // cut short reads as none, which claims nothing.
      Effect.catch(() => fs.writeFileString(deps.file, text, { mode: 0o600 })),
    );
  });
  const forget = Effect.suspend(() => {
    known.confirmed = false;
    return fs.remove(deps.file, { force: true });
  });

  const lastChange = deps.changed.pipe(Effect.orElseSucceed(() => null));
  const changed = lastChange.pipe(Effect.map((change) => change?.id ?? null));

  /**
   * The key Engine holds and its gateway's last change, each as of the other; null while Engine
   * doesn't say. Engine can wait a minute for a gateway and then answer with the key it held
   * before: a change since shows in its history. Without that, it has to say the same key twice.
   * It names a change before it makes it, so the key is only read against one made by then.
   */
  const heldNow = Effect.fn("CompanyGatewayKey.heldNow")(function* () {
    let before = yield* lastChange;
    let told: HeldGatewayKey | null = null;
    for (let asked = 0; asked < 2; asked += 1) {
      const key: HeldGatewayKey | null = yield* deps.held.pipe(Effect.orElseSucceed(() => null));
      if (key === null) return null;
      const last = yield* lastChange;
      const stands =
        last === null
          ? before === null && told?.origin === key.origin && told.account === key.account
          : before !== null && before.pending !== true && last.id === before.id;
      if (stands) return { key, last };
      before = last ?? before;
      told = key;
    }
    return null;
  });

  /**
   * Whose key Engine holds, by what Engine says. The change's id also tells for an ended key, or
   * while Engine opens on LibraOS Cloud: whether the key is the account's isn't said then.
   */
  const ownerOf = (
    { key, last }: { readonly key: HeldGatewayKey; readonly last: GatewayChange | null },
    record: OurKey | null,
  ) => {
    if (key.origin === null) return "nobody";
    if (key.origin === libraosGatewayOrigin()) {
      // A sign-in gives Engine LibraOS's key for models (`init --model-key`), which is no gateway
      // for workspaces: they open on LibraOS Cloud over it. One saved for that address is the
      // person's own, and workspaces open there.
      if (last === null ? key.opensCloud : last.origin !== key.origin) return "nobody";
      if (last === null && record === null) return "unsaid";
    }
    if (record === null || key.origin !== record.origin || key.account === false) return "person";
    if (last !== null && last.id !== null) {
      if (last.id === record.change) return "ours";
      // Not the change that put this key there.
      if (last.origin !== record.origin) return "person";
      if (record.change !== null && record.state !== "setting") return "person";
    }
    return key.account === true ? "ours" : "unsaid";
  };

  /** That owner, and which key it is where Engine tells; the owner is null while it doesn't answer. */
  const holder = Effect.fn("CompanyGatewayKey.holder")(function* (record: OurKey | null) {
    const now = yield* heldNow();
    if (now === null) {
      busy = true;
      return { owner: null, held: null };
    }
    const { key, last } = now;
    const held: AgentdHeldGatewayKey | null =
      key.origin === null || last === null ? null : { origin: key.origin, change: last.id };
    return { owner: ownerOf(now, record), held };
  });

  const change = (input: GatewayKeyInput, account?: AccountKey) =>
    deps.change(input, account).pipe(
      Effect.map((result) =>
        result.kind === "done"
          ? { reason: null, id: result.change ?? null, moved: false }
          : { reason: result.error.message, id: null, moved: result.moved === true },
      ),
      Effect.orElseSucceed(() => ({
        reason: "LibraOS Engine didn’t answer.",
        id: null,
        moved: false,
      })),
      Effect.tap(({ reason }) => {
        if (reason === null) return Effect.void;
        busy = true;
        return Effect.logInfo("LibraOS Gateway: LibraOS Engine didn't take the company gateway", {
          action: input.action,
          reason,
        });
      }),
    );

  /** Takes the recorded key out of Engine, if it is still there; false when that has to wait. */
  const remove = Effect.fn("CompanyGatewayKey.remove")(function* (record: OurKey) {
    const { owner } = yield* holder(record);
    if (owner === null) return false;
    if (owner === "unsaid") {
      known.problem = UNSAID;
      return false;
    }
    if (owner === "ours" && (yield* change({ action: "clear" })).reason !== null) return false;
    yield* forget;
    return true;
  });

  /** Whether the company's key may take the place of what Engine holds; if not, why is noted. */
  const free = Effect.fn("CompanyGatewayKey.free")(function* (
    { owner, held }: Effect.Success<ReturnType<typeof holder>>,
    record: OurKey | null,
    yes: typeof agreed = null,
  ) {
    if (owner === "person") {
      known.personal = true;
      if (held !== null && yes !== null && yes !== "set" && sameKey(held, yes)) return true;
      known.kept = held ?? "untold";
      known.issued = null;
      if (record !== null) yield* forget;
    } else if (owner === "unsaid") {
      known.problem = UNSAID;
      // So the next look sees that they cleared it.
      known.askAt = 0;
    }
    return owner === "nobody" || owner === "ours";
  });

  const ask = Effect.fn("CompanyGatewayKey.ask")(function* (renew: string | null) {
    const answer = yield* deps.ask(renew);
    const now = yield* Clock.currentTimeMillis;
    if (answer.kind !== "failed") known.refused = answer.kind === "none";
    if (answer.kind === "failed") {
      const wait = Math.min(RETRY_FIRST * 2 ** known.failures, REFUSED_AGAIN);
      known.failures += 1;
      known.askAt = now + Math.max(wait, answer.retryAfter);
    } else {
      known.failures = 0;
      // An ended key is half an answer: the new one is asked for as soon as Engine is ready for it.
      if (answer.kind !== "ended")
        known.askAt = now + (answer.kind === "none" ? REFUSED_AGAIN : ASK_AGAIN);
    }
    return answer;
  });

  const follow = Effect.fn("CompanyGatewayKey.follow")(function* (
    seen: CompanyKeySeen | null,
    yes: typeof agreed,
  ) {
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
    if (typeof known.said === "string" && known.issued !== null) {
      // Never installed, and not theirs to use any more.
      known.issued = null;
      // Its hour doesn't hold up a new one, should they get back.
      if (known.said === "none") known.askAt = 0;
    }
    if (known.said === "none") {
      if (ours !== null) yield* remove(ours);
      return;
    }
    if (yes === null && record?.state === "left" && sameAccount(record.account, account)) return;
    if (ours === null && (known.said === null || known.said === "unissued")) return;
    if (known.personal) return;

    const now = yield* Clock.currentTimeMillis;
    // Console's word that there is no key stands, also when Engine was too busy to let ours go.
    if (known.refused && ours !== null) {
      if (yield* remove(ours)) ours = null;
      else if (now < known.askAt) return;
    }
    if (seen !== null && known.confirmed) {
      // The person can have set another in Engine since. Its history says so in one short read.
      const last = yield* changed;
      if (last === null || last !== ours?.change) known.confirmed = false;
    }
    const due = ours?.state === "set" && (!known.checked || now >= ours.endsAt - RENEW_BEFORE);
    if (ours?.state === "set" && !due && known.confirmed) return;
    const signIn = yield* deps.signIn;
    if (signIn === "other") {
      // Whether Engine holds a key of the person's own, for which no sign-in is needed. Asked once
      // for each credits read, not at every look.
      if (seen !== null) yield* free(yield* holder(ours), ours);
      return;
    }
    if (signIn === "wait") return;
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
        ours = { ...ours, state: "ended" };
        yield* write(ours);
      } else mayAsk = false;
    }

    if (wanted ? known.issued === null && !mayAsk : known.confirmed) return;
    let since = yield* lastChange;
    const before = yield* holder(ours);
    if (!wanted && (before.owner === "ours" || before.owner === "unsaid")) {
      known.confirmed = true;
      return;
    }
    if (!(yield* free(before, ours, yes))) return;

    if (known.issued === null || now >= known.issued.endsAt - RENEW_BEFORE) {
      known.issued = null;
      if (!mayAsk) return;
      const answer = yield* ask(null);
      if (answer.kind === "none" && ours !== null) yield* remove(ours);
      if (answer.kind !== "issued") return;
      known.issued = answer;
    }
    const { keyId, origin, key, endsAt } = known.issued;
    if (ours !== null && ours.origin !== origin) {
      if (!(yield* remove(ours))) return;
      ours = null;
      since = yield* lastChange;
    }
    // Asked again: the person can have set their own in Engine while Console answered. A change while
    // Engine answers shows in its history, read last; the next look then starts over.
    const after = yield* holder(ours);
    const same = (yield* lastChange)?.id === since?.id;
    // Console's new key ended ours, and whose an ended one is Engine no longer says.
    const stillOurs =
      after.owner === "unsaid" && before.owner === "ours" && same && (since?.id ?? null) !== null;
    if (!stillOurs && !(yield* free(after, ours, yes))) return;
    if (!same) return;
    const next = { origin, keyId, endsAt, account: accountOf(account) };
    const stood = yield* read;
    // Before Engine has it: a stop in between must not leave a key that reads as the person's.
    yield* write({ ...next, state: "setting", change: ours?.change ?? null });
    const set = { action: "set", url: origin, key } as const;
    const { reason, id, moved } = yield* change(set, { last: since });
    if (moved) {
      // Engine has none of ours from this, and a record that says it may would hide whose key it
      // holds. Their yes wasn't for that one, so they are asked anew.
      yield* stood === null ? forget : write(stood);
      yield* free(yield* holder(ours), ours);
      return;
    }
    // Theirs until now, with their yes. Whose it is after a refusal, the next look asks.
    known.personal = false;
    known.problem = reason;
    if (reason !== null) return;
    yield* write({ ...next, state: "set", change: id });
    known.issued = null;
    known.confirmed = known.checked = true;
    yield* deps.given(origin, key);
  });

  const followed = Effect.suspend(() => {
    const seen = heard;
    const yes = agreed;
    heard = agreed = null;
    busy = false;
    return follow(seen, yes);
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("LibraOS Gateway: could not follow the company gateway's key", { cause }),
    ),
    Effect.tap(() => {
      const wait = Math.min(RETRY_FIRST * 2 ** known.undone, LOOK_EVERY);
      known.undone = busy ? known.undone + 1 : 0;
      return busy ? Queue.offer(retries, wait) : Effect.void;
    }),
    Effect.repeat({ while: () => heard !== null }),
  );
  const hear = (seen: CompanyKeySeen | null) =>
    Effect.sync(() => {
      if (seen !== null) heard = seen;
    });

  /** The person asks for the company gateway in Settings, or as they send (core#2211). */
  const take = Effect.fn("CompanyGatewayKey.take")(function* (
    replace: AgentdHeldGatewayKey | undefined,
  ): Effect.fn.Return<AgentdWorkspaceGatewayKey> {
    const revision = yield* deps.revision;
    // As after a sign-in: Console is asked now, also right after its last answer.
    const said = known.revision === revision ? known.said : null;
    known = { ...nothingKnown(revision), said };
    agreed = replace ?? "set";
    yield* followed;
    const record = yield* read;
    if (record?.state === "set" && known.confirmed) return { kind: "done" };
    const { kept, problem } = known;
    if (problem !== null) return { kind: "error", error: { code: "failed", message: problem } };
    if ((yield* deps.signIn) === "other")
      return { kind: "error", error: { code: "no_credential", message: OTHER_SIGN_IN } };
    if (kept === "untold") return { kind: "error", error: { code: "failed", message: UNTOLD } };
    if (kept !== null) return { kind: "held", key: kept };
    return { kind: "error", error: { code: "unreachable", message: NOT_SET } };
  });

  return {
    /** True while a key set here is recorded, so a start knows to look after it. */
    recorded: read.pipe(Effect.map((record) => record !== null && record.state !== "left")),
    /** Takes a credits read's word, which a `follow` under way then goes by before it ends. */
    hear,
    /**
     * Brings Engine's key in line with the account, and with `seen` when a credits read gave one:
     * set, renewed or removed. What Engine or Console can't be asked now waits for the next call.
     */
    follow: (seen: CompanyKeySeen | null) =>
      hear(seen).pipe(Effect.andThen(followed.pipe(lock.withPermits(1)))),
    /** Done when the next look is due: in a minute, or sooner after Engine was too busy. */
    nextLook: Queue.take(retries).pipe(
      Effect.flatMap((wait) => Effect.sleep(wait)),
      Effect.timeoutOption(LOOK_EVERY),
    ),
    /** Called at least once a minute: the first one after a sleep renews the key in any case. */
    look: Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (now - lastLook > SLEPT) {
        known.checked = false;
        known.askAt = 0;
      }
      lastLook = now;
      yield* followed;
    }).pipe(lock.withPermits(1)),
    /** A new sign-in: a gateway the person had set aside is set again. */
    signedIn: read.pipe(
      Effect.flatMap((record) => (record?.state === "left" ? forget : Effect.void)),
      Effect.tap(() => Effect.sync(() => void (known = nothingKnown(-1)))),
      Effect.ignore,
      lock.withPermits(1),
    ),
    /**
     * The person's own set or clear in Settings: once Engine takes it, ours is forgotten. Or their
     * wish for the company's key, which leaves the choice they made before.
     */
    byPerson: Effect.fn("CompanyGatewayKey.byPerson")(function* (
      input: AgentdWorkspaceGatewayKeyInput,
    ) {
      if (input.action === "company") return yield* take(input.replace);
      const before = yield* read;
      const current = known.revision === (yield* deps.revision);
      // Also while LibraOS hasn't said: it can still name a gateway the person just set aside.
      const issues = !current || known.said === null || typeof known.said !== "string";
      const account =
        (yield* deps.account.pipe(Effect.orElseSucceed(() => null))) ?? before?.account;
      if (account === undefined || (before === null && !issues)) return yield* deps.change(input);
      // Another team gets no key here, so a choice made on it needs no record, and leaves the one
      // made for the account that signed in.
      if ((before === null || before.state === "left") && (yield* deps.signIn) === "other")
        return yield* deps.change(input);
      // First, so a stop in between can never have their key taken for ours.
      const saved = yield* write({ state: "left", account: accountOf(account) }).pipe(
        Effect.as(true),
        Effect.catch((cause) =>
          Effect.logWarning("LibraOS Gateway: could not save the person's own gateway choice", {
            cause,
          }).pipe(Effect.as(false)),
        ),
      );
      if (!saved && before !== null && before.state !== "left")
        return { kind: "error" as const, error: { code: "failed" as const, message: NOT_SAVED } };
      const restore = (before === null ? forget : write(before)).pipe(Effect.ignore({ log: true }));
      return yield* deps.change(input).pipe(
        Effect.tap((result) =>
          result.kind === "done" ? Effect.sync(() => void (known.issued = null)) : restore,
        ),
        Effect.onError(() => restore),
      );
    }, lock.withPermits(1)),
    /**
     * The gateway Engine may still hold a key of, though its account isn't signed in here any more
     * (core#2181): that key is on its way out, also while Engine is too busy. Null when none is.
     */
    leaving: Effect.gen(function* () {
      const record = yield* read;
      if (record === null || record.state === "left") return null;
      const account = yield* deps.account;
      return account !== null && sameAccount(record.account, account) ? null : record.origin;
    }).pipe(Effect.orElseSucceed(() => null)),
    /** Where the key stands here, for the credits answer; nothing when none is to be set. */
    setUp: Effect.fn("CompanyGatewayKey.setUp")(function* (
      workspaceLimits: CompanyWorkspaceLimits,
    ): Effect.fn.Return<CompanySetUp> {
      const { personal, refused, problem } =
        known.revision === (yield* deps.revision) ? known : nothingKnown(-1);
      if (refused) return {};
      const account = yield* deps.account.pipe(Effect.orElseSucceed(() => null));
      const record = yield* read;
      const mine =
        record !== null && account !== null && sameAccount(record.account, account) ? record : null;
      if (mine?.state === "set" && (yield* Clock.currentTimeMillis) < mine.endsAt)
        return { setUp: "here", workspaceLimits, origin: mine.origin };
      const signIn = yield* deps.signIn;
      if (signIn === "wait") return { setUp: "pending", workspaceLimits };
      if (mine?.state === "left" || personal)
        return account?.viewer === true ? {} : { ownChoice: true };
      if (signIn === "other")
        return account?.viewer === true ? {} : { needsSignIn: true, workspaceLimits };
      return { setUp: problem === null ? "pending" : { problem }, workspaceLimits };
    }),
  };
});

import {
  type AgentdError,
  type AgentdWorkspaceDefaults,
  type AgentdWorkspaceGatewayKey,
  type AgentdWorkspaceGatewayKeyInput,
  type LibraosCompanyGateway,
  libraosGatewayOrigin,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { gatewayOriginOf } from "../agentd/agentdWorkspaces.ts";
import type { DeviceAccount } from "./deviceSignIn.ts";
import type { CompanyKey } from "./gatewayCredits.ts";

// The company gateway's key for the signed-in person (core#2155): fetched with this computer's own
// LibraOS sign-in and set in LibraOS Engine, so their workspaces open on that gateway with no
// address or key to paste. Engine keeps the key; this file remembers only which one it was, since
// Engine doesn't say who set a key, and one the person set is theirs.

const CompanyKeyRecord = Schema.Struct({
  origin: Schema.String,
  keyId: Schema.String,
  account: Schema.Struct({
    email: Schema.String,
    workspace: Schema.String,
    tenantId: Schema.optionalKey(Schema.String),
  }),
  /**
   * setting: Engine may hold it; set: Engine took it; left: the person set or cleared the gateway
   * in Settings since, so this key isn't set again.
   */
  state: Schema.Literals(["setting", "set", "left"]),
});
type CompanyKeyRecord = typeof CompanyKeyRecord.Type;
const RecordJson = Schema.fromJsonString(CompanyKeyRecord);
const decodeRecord = Schema.decodeUnknownOption(RecordJson);
const encodeRecord = Schema.encodeSync(RecordJson);

export const companyKeyFile = (path: Path.Path, stateDir: string) =>
  path.join(stateDir, "agentd", "company-gateway.json");

/** A credits read's word on the key, and the connected LibraOS key it was read with. */
export interface CompanyKeySeen {
  readonly key: CompanyKey | "none" | "unnamed";
  readonly revision: number;
}

/**
 * Console's answer for the key: `none` when there is none now, `unavailable` when this computer's
 * sign-in can't fetch the account's; null when the read failed.
 */
export type CompanyKeyFetched =
  | { readonly keyId: string; readonly url: string; readonly key: string }
  | "none"
  | "unavailable"
  | null;

// A switched account has no tenant here, so it never passes for the one that was signed in to.
const sameAccount = (a: DeviceAccount, b: DeviceAccount) =>
  a.email.toLowerCase() === b.email.toLowerCase() &&
  a.workspace === b.workspace &&
  a.tenantId === b.tenantId;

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
  readonly fetch: (keyId: string | null) => Effect.Effect<CompanyKeyFetched>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // Every call to Engine and Console for the key, and the person's own in Settings, one at a time.
  const lock = yield* Semaphore.make(1);
  // Engine was seen to hold the recorded key since the server started.
  let confirmed = false;
  // The key id that isn't set here for a reason that lasts: Engine holds a key of the person's.
  let declined: string | null = null;
  let problem: string | null = null;
  let last: CompanyKeySeen | null = null;

  const read = fs.readFileString(deps.file).pipe(
    Effect.map((text) => Option.getOrNull(decodeRecord(text))),
    Effect.orElseSucceed(() => null),
  );
  const write = Effect.fn("CompanyGatewayKey.write")(function* (record: CompanyKeyRecord) {
    yield* fs.makeDirectory(path.dirname(deps.file), { recursive: true });
    yield* fs.writeFileString(`${deps.file}.tmp`, encodeRecord(record), { mode: 0o600 });
    yield* fs.rename(`${deps.file}.tmp`, deps.file);
  });
  const forget = fs.remove(deps.file, { force: true });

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
  const remove = Effect.fn("CompanyGatewayKey.remove")(function* (record: CompanyKeyRecord) {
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
    confirmed = false;
    return true;
  });

  const follow = Effect.fn("CompanyGatewayKey.follow")(function* (seen: CompanyKeySeen | null) {
    const account = yield* deps.account;
    let record = yield* read;
    let ours = record?.state === "left" ? null : record;
    if (ours !== null && (account === null || !sameAccount(ours.account, account))) {
      if (!(yield* remove(ours))) return false;
      record = ours = null;
    }
    if (seen === null || account === null || seen.revision !== (yield* deps.revision)) return true;
    last = seen;
    const { key } = seen;
    if (key === "none") return ours === null || (yield* remove(ours));
    const keyId = key === "unnamed" ? null : key.keyId;
    if (keyId === null && ours === null) return true;
    if (keyId !== null && keyId === declined) return true;
    if (record !== null && record.keyId === keyId)
      if (record.state === "left" || (record.state === "set" && confirmed)) return true;

    const holds = yield* held;
    if (holds === null) return false;
    if (holds.origin !== null && holds.origin !== ours?.origin) {
      declined = keyId;
      if (ours !== null) yield* forget;
      return true;
    }
    if (ours?.state === "set" && ours.keyId === keyId && holds.origin !== null) {
      confirmed = true;
      return true;
    }
    const fetched = yield* deps.fetch(keyId);
    if (fetched === null) return false;
    if (fetched === "none" || fetched === "unavailable") {
      declined = keyId;
      return fetched === "unavailable" || ours === null || (yield* remove(ours));
    }
    if (ours?.state === "set" && ours.keyId === fetched.keyId && holds.origin !== null) return true;
    const origin = gatewayOriginOf(fetched.url);
    if (origin === null) return false;
    if (ours !== null && ours.origin !== origin && !(yield* remove(ours))) return false;
    const next = { origin, keyId: fetched.keyId, account: accountOf(account) };
    // Before Engine has it: a stop in between must not leave a key that reads as the person's.
    yield* write({ ...next, state: "setting" });
    problem = yield* change({ action: "set", url: origin, key: fetched.key });
    if (problem !== null) return false;
    yield* write({ ...next, state: "set" });
    confirmed = true;
    return true;
  });

  return {
    /** True while a key set here is recorded, so a start knows to look after it. */
    recorded: read.pipe(Effect.map((record) => record !== null && record.state !== "left")),
    /**
     * Brings Engine's key in line with the account, and with `seen` when a credits read gave one.
     * False when Engine or Console couldn't be asked, and it is to be tried again.
     */
    follow: (seen: CompanyKeySeen | null) =>
      follow(seen).pipe(
        lock.withPermits(1),
        Effect.catchCause((cause) =>
          Effect.logWarning("LibraOS Gateway: could not follow the company gateway's key", {
            cause,
          }).pipe(Effect.as(false)),
        ),
      ),
    /** A new sign-in: a key the person had set aside is set again. */
    signedIn: read.pipe(
      Effect.flatMap((record) => (record?.state === "left" ? forget : Effect.void)),
      Effect.tap(() => Effect.sync(() => void (declined = problem = null))),
      Effect.ignore,
      lock.withPermits(1),
    ),
    /** The person's own set or clear in Settings: once Engine takes it, ours is forgotten. */
    byPerson: Effect.fn("CompanyGatewayKey.byPerson")(function* (
      input: AgentdWorkspaceGatewayKeyInput,
    ) {
      const before = yield* read;
      const now = last?.revision === (yield* deps.revision) ? last.key : null;
      const keyId = now === null || typeof now === "string" ? before?.keyId : now.keyId;
      const account =
        (yield* deps.account.pipe(Effect.orElseSucceed(() => null))) ?? before?.account;
      if (keyId === undefined || account === undefined) return yield* deps.change(input);
      // First, so a stop in between can never have their key taken for ours.
      yield* write({
        origin: before?.origin ?? "",
        keyId,
        account: accountOf(account),
        state: "left",
      }).pipe(Effect.ignore({ log: true }));
      const restore = (before === null ? forget : write(before)).pipe(Effect.ignore({ log: true }));
      return yield* deps.change(input).pipe(
        Effect.tap((result) => (result.kind === "done" ? Effect.void : restore)),
        Effect.onError(() => restore),
      );
    }, lock.withPermits(1)),
    /** Where `key` stands here, for the credits answer; nothing when it isn't to be set. */
    setUp: (key: CompanyKey) =>
      read.pipe(
        Effect.map((record): Pick<LibraosCompanyGateway, "setUp" | "workspaceLimits"> => {
          const { keyId, workspaceLimits } = key;
          const recorded = record?.keyId === keyId ? record.state : null;
          if (recorded === "set") return { setUp: "here", workspaceLimits };
          if (recorded === "left" || declined === keyId) return {};
          return { setUp: problem === null ? "pending" : { problem }, workspaceLimits };
        }),
      ),
  };
});

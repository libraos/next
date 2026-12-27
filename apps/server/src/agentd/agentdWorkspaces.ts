import {
  AgentdHandoffListJsonRow,
  AgentdHandoffShowJson,
  AgentdSha256,
  AgentdWorkspaceErrorCode,
  AgentdWorkspaceName,
  AgentdWorkspaceRemains,
  AgentdWorkspaceState,
  AgentdWorkspaceToSet,
  type AgentdError,
  type AgentdStartTaskResult,
  type AgentdWorkspace,
  type AgentdWorkspaceActionInput,
  type AgentdWorkspaceActionResult,
  type AgentdWorkspaceAgentAccess,
  type AgentdWorkspaceAgentAccessDisclosure,
  type AgentdWorkspaceAgentAccessDisclosureInput,
  type AgentdWorkspaceAgentAccessInput,
  type AgentdWorkspaceDefaults,
  type AgentdWorkspaceError,
  type AgentdWorkspaceGatewayKey,
  type AgentdWorkspaceGatewayKeyInput,
  type AgentdWorkspacePorts,
  type AgentdWorkspaces,
  type AgentdWorkspaceTask,
  type AgentdWorkspaceTaskInput,
  type AgentdWorkspaceTasks,
} from "@t3tools/contracts/agentd";
import * as Clock from "effect/Clock";
import * as Option from "effect/Option";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import type { ProcessRunner } from "../processRunner.ts";
import { agentdTask, agentdTaskRow } from "./agentdJson.ts";

// An Engine before `workspace … --json` says so in these words.
export const UNSUPPORTED = /\bunknown (?:sub)?command\b|\bflag provided but not defined\b/i;

const isName = Schema.is(AgentdWorkspaceName);
const isState = Schema.is(AgentdWorkspaceState);
const isCode = Schema.is(AgentdWorkspaceErrorCode);
const isRemains = Schema.is(AgentdWorkspaceRemains);
const isRow = Schema.is(AgentdHandoffListJsonRow);
const decodeShow = Schema.decodeUnknownOption(AgentdHandoffShowJson);
const isSha256 = Schema.is(AgentdSha256);
const isToSetItem = Schema.is(AgentdWorkspaceToSet.fields.item);

export type Output = {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number | null;
};

export const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const amount = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

export const text = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value.slice(0, 500) : null;

/** The JSON objects Engine printed, one per line; anything else on a line is skipped. */
export function lines(stdout: string): Array<Record<string, unknown>> {
  return stdout.split("\n").flatMap((line) => {
    try {
      const parsed = record(JSON.parse(line));
      return parsed === null ? [] : [parsed];
    } catch {
      return [];
    }
  });
}

// Engine's form of a LibraOS Cloud workspace's Console id (workspaceCloudIDRE).
const CONSOLE_ID = /^cws_[0-9a-f]{8,64}$/;

function workspaceOf(value: unknown): AgentdWorkspace | null {
  const raw = record(value);
  if (raw === null || !isName(raw.name)) return null;
  const spend = record(raw.spend);
  const limit = record(raw.limit);
  const reached = limit?.reached;
  const currency = raw.currency;
  return {
    name: raw.name,
    state: isState(raw.state) ? raw.state : "unreachable",
    repo: text(raw.repo),
    problem: text(raw.problem),
    spentToday: amount(spend?.today),
    spentMonth: amount(spend?.month),
    limitPerDay: amount(limit?.per_day),
    limitPerMonth: amount(limit?.per_month),
    limitReached: reached === "day" || reached === "month" ? reached : null,
    pricePerHour: amount(raw.price_per_hour),
    currency: typeof currency === "string" && /^[A-Z]{3}$/.test(currency) ? currency : "USD",
    localKey: raw.local_key === true,
    ...(typeof raw.agent_access === "boolean" ? { agentAccess: raw.agent_access } : {}),
    ...(raw.opened_by === "person" || raw.opened_by === "agent" ? { openedBy: raw.opened_by } : {}),
    ...(typeof raw.console_id === "string" && CONSOLE_ID.test(raw.console_id)
      ? { consoleId: raw.console_id }
      : {}),
    ...ownGatewayOf(raw),
    ...unmanagedOf(raw),
  };
}

// Engine's problem with a workspace whose gateway is no longer the one set names both of them.
const OTHER_GATEWAY = /was started on the computing gateway (\S+), and \[gateway\] url now names /;

/**
 * The person's own gateway a workspace was opened on: a newer Engine's `model_gateway`, else
 * `provider` `gateway` (Engine keeps the provider it opened with), with the address only when
 * another gateway is set now. Nothing for LibraOS Cloud.
 */
function ownGatewayOf(raw: Record<string, unknown>): Pick<AgentdWorkspace, "ownGateway"> {
  const given =
    record(raw.model_gateway)?.url ??
    raw.model_gateway ??
    (typeof raw.problem === "string" ? OTHER_GATEWAY.exec(raw.problem)?.[1] : undefined);
  const named = typeof given === "string" ? gatewayOriginOf(given) : null;
  if (named !== null) return { ownGateway: { origin: named } };
  return raw.provider === "gateway" ? { ownGateway: { origin: null } } : {};
}

// Engine's words for a workspace it holds no key for; any other problem can be an outage.
const NO_KEY =
  /\bso no (?:gateway )?workspace can be managed\b|\[gateway\] url now names |\bthis Engine is now signed in to /;

/**
 * Whether Engine can manage it with what it holds now (core#2181), by its answer alone: the owner
 * it names is the one that opened it, whoever is signed in.
 */
function unmanagedOf(raw: Record<string, unknown>): Pick<AgentdWorkspace, "unmanaged"> {
  if (raw.state_detail === "missing") return { unmanaged: "missing" };
  return typeof raw.problem === "string" && NO_KEY.test(raw.problem) ? { unmanaged: "no_key" } : {};
}

export function workspaceErrorOf(value: unknown, fallback: string): AgentdWorkspaceError | null {
  const raw = record(value);
  if (raw === null) return null;
  return {
    code: isCode(raw.code) ? raw.code : "failed",
    message: text(raw.message) ?? fallback,
  };
}

const LIST_FAILED = "LibraOS Engine couldn’t list your workspaces.";
const ACTION_FAILED = "LibraOS Engine didn’t finish the command.";

export function workspacesOf(output: Output): AgentdWorkspaces {
  const found = lines(output.stdout);
  const refusal = found
    .map((line) => workspaceErrorOf(line.error, LIST_FAILED))
    .find((e) => e !== null);
  if (refusal) return { state: "failed", error: refusal };
  if (output.code !== 0 && (UNSUPPORTED.test(output.stderr) || UNSUPPORTED.test(output.stdout)))
    return { state: "unsupported" };
  const list = output.code === 0 ? found.find((line) => Array.isArray(line.workspaces)) : undefined;
  if (list === undefined)
    return { state: "failed", error: { code: "failed", message: LIST_FAILED } };
  const workspaces = (list.workspaces as Array<unknown>).flatMap((entry) => {
    const workspace = workspaceOf(entry);
    return workspace === null ? [] : [workspace];
  });
  return { state: "listed", workspaces };
}

/**
 * `workspace defaults --json`. An Engine without it, or an answer that can't be read, is
 * "unsupported": the form then asks for a name only and Engine's own configured limit applies.
 */
const PORTS_FAILED = "LibraOS Engine didn’t say what is listening in the workspace.";

/** `workspace ports NAME --json`: what listens inside; a row that isn't a port is left out. */
export function workspacePortsOf(output: Output): AgentdWorkspacePorts {
  const all = lines(output.stdout);
  const refusal = all
    .map((line) => workspaceErrorOf(line.error, PORTS_FAILED))
    .find((error) => error !== null);
  if (refusal !== undefined) return { kind: "error", error: refusal };
  const rows = all.find((line) => Array.isArray(line.ports))?.ports;
  if (output.code !== 0 || !Array.isArray(rows))
    return {
      kind: "error",
      error: UNSUPPORTED.test(output.stderr)
        ? {
            code: "engine_older",
            message: "This LibraOS Engine can’t list a workspace’s ports. Update LibraOS Engine.",
          }
        : { code: "failed", message: PORTS_FAILED },
    };
  const ports = new Map<number, string | null>();
  for (const row of rows.map(record)) {
    const port = row?.port;
    if (typeof port === "number" && Number.isInteger(port) && port >= 1 && port <= 65_535)
      ports.set(port, ports.get(port) ?? text(row?.process)?.slice(0, 80) ?? null);
  }
  return {
    kind: "ports",
    ports: [...ports]
      .toSorted(([a], [b]) => a - b)
      .map(([port, process]) => ({ port, process, localAddress: null })),
  };
}

const KEY_FAILED = "LibraOS Engine didn’t save the gateway key.";

/** The gateway's origin, for https or a loopback address; null for anything else. */
export function gatewayOriginOf(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username !== "" || url.password !== "") return null;
  return url.protocol === "https:" || (url.protocol === "http:" && loopback) ? url.origin : null;
}

/** A saved gateway as the key input Engine takes; one without a key, or gone, stays `use` and is refused. */
export function savedGatewayKeyInput(
  input: AgentdWorkspaceGatewayKeyInput,
  saved: { readonly base: string; readonly key: string | null } | null,
): AgentdWorkspaceGatewayKeyInput {
  if (input.action !== "use" || saved === null || saved.key === null) return input;
  return { action: "set", url: saved.base, key: saved.key };
}

/** What Engine itself takes; the company gateway's key is got first (companyGatewayKey.ts). */
export type GatewayKeyInput = Exclude<
  AgentdWorkspaceGatewayKeyInput,
  { readonly action: "company" }
>;

/** Engine's own answer to it. */
type GatewayKeyAnswer = Exclude<AgentdWorkspaceGatewayKey, { readonly kind: "held" }>;

export type GatewayKeyChanged = GatewayKeyAnswer & {
  /** The id of an account key's own change in Engine's history, null when it can't be told. */
  readonly change?: string | null;
  /** The gateway's last change isn't the expected one, or isn't made yet: Engine was told nothing. */
  readonly moved?: true;
};

/** A sign-in's key, which Engine then tells from one the person set. */
export interface AccountKey {
  /** The gateway's last change it may follow, as `gatewayChange` gave it: a later one can be theirs. */
  readonly last: GatewayChange | null;
}

/** `workspace credential set|clear --json`: exit 0 is done; else Engine's reason, never the key. */
function workspaceGatewayKeyOf(output: Output, secret: string): GatewayKeyAnswer {
  const refusal = lines(output.stdout)
    .map((line) => workspaceErrorOf(line.error, KEY_FAILED))
    .find((error) => error !== null);
  if (refusal === undefined) {
    if (output.code === 0) return { kind: "done" };
    return { kind: "error", error: { code: "failed", message: KEY_FAILED } };
  }
  const message =
    secret === "" ? refusal.message : refusal.message.split(secret).join("[redacted]");
  return { kind: "error", error: { ...refusal, message } };
}

export function workspaceDefaultsOf(output: Output): AgentdWorkspaceDefaults {
  const answer = lines(output.stdout).find((line) => record(line.credential) !== null);
  if (output.code !== 0 || answer === undefined) return { state: "unsupported" };
  const credential = record(answer.credential)?.state;
  // Engine names LibraOS Cloud, and leaves the gateway out.
  const provider = answer.provider ?? "gateway";
  const limit = record(answer.limit);
  const sizes = Array.isArray(answer.sizes) ? answer.sizes.map(record) : [];
  const size = sizes.find((entry) => entry?.name === answer.default_size) ?? sizes[0];
  const currency = answer.currency;
  return {
    state: "read",
    ...(provider === "cloud" || provider === "gateway" ? { provider } : {}),
    credential: credential === "key_file" || credential === "account" ? credential : "none",
    gateway: text(record(answer.credential)?.gateway),
    agreementAccepted: record(answer.agreement)?.accepted === true,
    availableUsd: amount(record(answer.available)?.usd),
    pricePerHour: amount(size?.price_per_hour),
    limitPerDay: amount(limit?.per_day),
    limitPerMonth: amount(limit?.per_month),
    currency: typeof currency === "string" && /^[A-Z]{3}$/.test(currency) ? currency : "USD",
    canOpen: answer.can_open === true,
    reason: isCode(answer.reason) ? answer.reason : null,
  };
}

/** The key Engine holds for a gateway, for workspaces. */
export interface HeldGatewayKey {
  /** Null: Engine holds none. */
  readonly origin: string | null;
  /** Set as the account's (`--account`); null when Engine doesn't say. */
  readonly account: boolean | null;
  /** New workspaces open on LibraOS Cloud, not on this gateway. */
  readonly opensCloud: boolean;
}

const jsonOf = (output: Output): unknown => {
  if (output.code !== 0) return null;
  try {
    return JSON.parse(output.stdout);
  } catch {
    return null;
  }
};

/** `config get`: the gateway set with a key, null for none; undefined when Engine doesn't answer. */
function gatewaySettingOf(output: Output): string | null | undefined {
  const settings = record(jsonOf(output));
  if (settings === null) return undefined;
  return settings["gateway.key_file"] === "configured" ? text(settings["gateway.url"]) : null;
}

/** The last change of Engine's gateway. */
export interface GatewayChange {
  /** Null: it never changed. */
  readonly id: string | null;
  /** The gateway a person or this app saved; null for a clear, and for `init --model-key`. */
  readonly origin: string | null;
  /** Engine is still at it, so it can hold the key from before or the new one. The id stays. */
  readonly pending?: true;
}

// Engine shows its newest 50 changes.
const HISTORY_SHOWN = 50;
// Engine makes a change within seconds of naming it. One pending for longer was cut short: it stays
// so for good, made or not.
const PENDING_FOR = Duration.toMillis("5 minutes");

/** `config history`, newest first; null when Engine doesn't say. */
function settingsHistoryOf(output: Output) {
  const history = jsonOf(output);
  return Array.isArray(history) ? history.map(record) : null;
}
type SettingsHistory = ReturnType<typeof settingsHistoryOf>;

const changedGateway = (change: Record<string, unknown> | null) =>
  (change?.key === "gateway.url" || change?.key === "gateway+dispatch") &&
  change.state !== "failed";

/** The gateway's last change, null when Engine doesn't say, also not whether it was made. */
function gatewayChangeOf(history: SettingsHistory, now: number): GatewayChange | null {
  if (history === null) return null;
  const last = history.find(changedGateway);
  if (last === undefined) return history.length < HISTORY_SHOWN ? { id: null, origin: null } : null;
  const id = text(last?.id);
  const pending = last?.state === "pending";
  if (pending && now - Date.parse(text(last.created) ?? "") > PENDING_FOR) return null;
  // "https://gateway.example.com/v1 (key changed …)", "(cleared …)" or "init --model-key".
  const [address = ""] = (text(last?.new_value) ?? "").split(" ");
  if (id === null) return null;
  return { id, origin: gatewayOriginOf(address), ...(pending ? { pending } : {}) };
}

/**
 * The id of a change made between two reads of the history; null when it can't be told from
 * another made in that time. The history doesn't say which of them put which key there.
 */
function onlyGatewayChange(before: SettingsHistory, after: SettingsHistory): string | null {
  if (before === null || after === null) return null;
  const known = new Set(before.map((change) => text(change?.id)));
  const since = after.filter((change) => !known.has(text(change?.id)));
  // More than Engine shows: another can be out of sight.
  if (since.length >= HISTORY_SHOWN) return null;
  const [only, ...others] = since.filter(changedGateway);
  return others.length === 0 ? text(only?.id) : null;
}

/** open's and wake's `to_set`: an item or a place Engine doesn't name is left out; null for none. */
function toSetOf(value: unknown): Array<AgentdWorkspaceToSet> | null {
  if (!Array.isArray(value)) return null;
  return value.flatMap((entry) => {
    const raw = record(entry);
    if (raw === null || !isToSetItem(raw.item)) return [];
    const commands = Array.isArray(raw.commands) ? raw.commands : [];
    return [
      {
        item: raw.item,
        reason: text(raw.reason) ?? "",
        oneOf: raw.one_of === true,
        commands: commands.flatMap((line) => {
          const command = record(line);
          const where = command?.where;
          const shown = text(command?.command);
          return (where === "here" || where === "inside") && shown !== null
            ? [{ where, command: shown }]
            : [];
        }),
      },
    ];
  });
}

/** open's stages come first; its last line, like every other command's only one, is the answer. */
export function workspaceActionOf(output: Output): AgentdWorkspaceActionResult {
  const last = lines(output.stdout).at(-1);
  const failed: AgentdWorkspaceActionResult = {
    kind: "error",
    error: { code: "failed", message: ACTION_FAILED },
  };
  if (last === undefined) return failed;
  const refusal = workspaceErrorOf(last.error, ACTION_FAILED);
  if (refusal !== null) return { kind: "error", error: refusal };
  if (output.code !== 0) return failed;
  const workspace = workspaceOf(last.workspace);
  if (workspace !== null) {
    const toSet = toSetOf(record(last.workspace)?.to_set);
    return toSet === null
      ? { kind: "workspace", workspace }
      : { kind: "workspace", workspace, toSet };
  }
  const removed = record(last.removed);
  if (removed !== null && isName(removed.name))
    return {
      kind: "removed",
      name: removed.name,
      gatewayConfirmed: removed.gateway_confirmed === true,
      remains: Array.isArray(removed.remains) ? removed.remains.filter(isRemains) : [],
    };
  return failed;
}

const RENEW_FAILED = "LibraOS Engine didn’t say whether the workspace got a new key.";

/** `workspace renew-key NAME --json`: whether a key was put in, never the key itself. */
function workspaceKeyOf(output: Output): AgentdWorkspaceActionResult {
  if (output.code !== 0 && (UNSUPPORTED.test(output.stderr) || UNSUPPORTED.test(output.stdout)))
    return {
      kind: "error",
      error: {
        code: "engine_older",
        message:
          "This LibraOS Engine can’t give a running workspace a new key. Update LibraOS Engine.",
      },
    };
  const last = lines(output.stdout).at(-1);
  const refusal = workspaceErrorOf(last?.error, RENEW_FAILED);
  if (refusal !== null) return { kind: "error", error: refusal };
  const renewed = record(last?.workspace_key)?.renewed;
  return output.code === 0 && typeof renewed === "boolean"
    ? { kind: "key", renewed }
    : { kind: "error", error: { code: "failed", message: RENEW_FAILED } };
}

const ACCESS_FAILED = "LibraOS Engine didn’t say whether AI sessions may use the workspace.";

/** `workspace set NAME agent-access on|off --json`: the switch as Engine now keeps it. */
export function workspaceAgentAccessOf(output: Output): AgentdWorkspaceAgentAccess {
  const all = lines(output.stdout);
  const refusal = all
    .map((line) => workspaceErrorOf(line.error, ACCESS_FAILED))
    .find((error) => error !== null);
  if (refusal !== undefined) return { kind: "error", error: refusal };
  const on = all.map((line) => record(line.set)?.agent_access).find((v) => typeof v === "boolean");
  if (output.code === 0 && on !== undefined) return { kind: "set", agentAccess: on };
  return {
    kind: "error",
    error: UNSUPPORTED.test(output.stderr)
      ? {
          code: "engine_older",
          message:
            "This LibraOS Engine can’t let AI sessions use a workspace. Update LibraOS Engine.",
        }
      : { code: "failed", message: ACCESS_FAILED },
  };
}

const DISCLOSURE_FAILED =
  "LibraOS Engine didn’t say what AI sessions could do in the workspace, so nothing was changed.";
// Engine's text is a few paragraphs; a longer one is refused whole, as cutting it would show the
// person less than the digest they confirm covers.
const DISCLOSURE_MAX = 16_000;

/** `workspace set NAME agent-access --disclosure --json`: Engine's text and its digest, verbatim. */
export function workspaceAgentAccessDisclosureOf(
  output: Output,
): AgentdWorkspaceAgentAccessDisclosure {
  const all = lines(output.stdout);
  const error = all.map((line) => record(line.error)).find((value) => value !== null);
  const said = error?.message;
  // An Engine before --disclosure refuses the flag as a usage error, in Go's flag words.
  if (error?.code === "usage" && typeof said === "string" && UNSUPPORTED.test(said))
    return { kind: "unsupported" };
  const refusal = workspaceErrorOf(error, DISCLOSURE_FAILED);
  if (refusal !== null) return { kind: "error", error: refusal };
  const disclosure = all.map((line) => record(line.disclosure)).find((value) => value !== null);
  const shown = disclosure?.text;
  const sha256 = disclosure?.sha256;
  if (
    output.code === 0 &&
    typeof shown === "string" &&
    shown.trim() !== "" &&
    shown.length <= DISCLOSURE_MAX &&
    isSha256(sha256)
  )
    return { kind: "disclosure", text: shown, sha256 };
  if (output.code !== 0 && (UNSUPPORTED.test(output.stderr) || UNSUPPORTED.test(output.stdout)))
    return { kind: "unsupported" };
  return { kind: "error", error: { code: "failed", message: DISCLOSURE_FAILED } };
}

/** `workspace tasks NAME --json`: its rows are data from a machine tasks run in. */
export function workspaceTasksOf(name: string, output: Output): AgentdWorkspaceTasks | null {
  const answer = lines(output.stdout).find((line) => Array.isArray(line.tasks));
  if (output.code !== 0 || answer === undefined) return null;
  const tasks = (answer.tasks as Array<unknown>).flatMap((row) => {
    if (!isRow(row)) return [];
    const task = agentdTaskRow(row);
    // A row is shown in this workspace whatever its own placement says, except the cloud's.
    return [task.placement === "cloud" ? task : { ...task, workspace: name }];
  });
  return {
    name,
    reachable: answer.reachable === true,
    updatedAt: text(answer.updated_at),
    tasks,
  };
}

const TASK_FAILED = "LibraOS Engine couldn’t read the task in the workspace.";

/**
 * `workspace task NAME ID --json`: `task` is the inside Engine's `handoff show`, data from a machine
 * tasks run in, read through the same decoder as this computer's own tasks.
 */
export function workspaceTaskOf(id: string, output: Output): AgentdWorkspaceTask {
  const last = lines(output.stdout).at(-1);
  const refusal = workspaceErrorOf(last?.error, TASK_FAILED);
  if (refusal !== null) return { kind: "error", error: refusal };
  if (output.code !== 0 && (UNSUPPORTED.test(output.stderr) || UNSUPPORTED.test(output.stdout)))
    return {
      kind: "error",
      error: {
        code: "engine_older",
        message: "This LibraOS Engine can’t show a workspace task. Update LibraOS Engine.",
      },
    };
  if (output.code !== 0 || last === undefined || last.id !== id)
    return { kind: "error", error: { code: "failed", message: TASK_FAILED } };
  const show = last.task === null ? Option.none() : decodeShow(last.task);
  const task = Option.isSome(show) && show.value.id === id ? agentdTask(show.value, null) : null;
  if (last.task !== null && task === null)
    return { kind: "error", error: { code: "failed", message: TASK_FAILED } };
  return {
    kind: "task",
    reachable: last.reachable === true,
    updatedAt: text(last.updated_at),
    task,
  };
}

const STARTED = "LibraOS Engine didn’t say which task it started in the workspace.";

/** `workspace new`'s last line: the task as `handoff show --json` gives it, or the refusal. */
export function workspaceStartOf(
  name: string,
  output: Output,
):
  | { readonly kind: "started"; readonly task: AgentdStartTaskResult }
  | {
      readonly kind: "error";
      readonly error: AgentdWorkspaceError;
    } {
  const last = lines(output.stdout).at(-1);
  const refusal = workspaceErrorOf(last?.error, STARTED);
  if (refusal?.code === "folder_not_trusted")
    return {
      kind: "error",
      error: {
        code: refusal.code,
        message: `The task wasn’t started: the worker doesn’t trust the repository’s folder in workspace ${name} yet. Trust it once from the workspace’s Terminal, then start the task again. LibraOS Engine said: ${refusal.message}`,
      },
    };
  if (refusal !== null) return { kind: "error", error: refusal };
  if (output.code !== 0 && (UNSUPPORTED.test(output.stderr) || UNSUPPORTED.test(output.stdout)))
    return {
      kind: "error",
      error: {
        code: "engine_older",
        message: "This LibraOS Engine can’t start tasks in a workspace. Update LibraOS Engine.",
      },
    };
  const id = text(record(last?.task)?.id) ?? text(last?.id);
  if (output.code !== 0 || id === null)
    return { kind: "error", error: { code: "failed", message: STARTED } };
  // Exit 0 means the worker started: the task is read back before the worker claims it, so its
  // state still says offered. Only Engine's own `started: false` means it did not.
  const started = last?.started !== false;
  return {
    kind: "started",
    task: {
      id,
      started,
      note: started ? null : text(record(last?.not_started)?.message),
      workspace: name,
    },
  };
}

// An open waits for the machine to boot and Engine inside it to start.
const ACTION_TIMEOUT = {
  open: "20 minutes",
  stop: "5 minutes",
  wake: "10 minutes",
  rm: "5 minutes",
} as const;

export const makeWorkspaces = ({
  binary,
  runProcess,
}: {
  readonly binary: Effect.Effect<string, AgentdError>;
  readonly runProcess: ProcessRunner["Service"]["run"];
}) => {
  const engine = Effect.fn("AgentdWorkspaces.engine")(function* (
    args: ReadonlyArray<string>,
    timeout: Duration.Input,
    stdin?: string,
  ) {
    const command = yield* binary;
    return yield* runProcess({
      command,
      args,
      timeout,
      maxOutputBytes: 1024 * 1024,
      ...(stdin === undefined ? {} : { stdin }),
    }).pipe(Effect.orElseSucceed((): Output => ({ stdout: "", stderr: "", code: null })));
  });
  // An action bumps `acted`; until a refreshed read has caught up with it, a list read asks the
  // gateway again instead of answering from Engine's cache, which can predate the action.
  let acted = 0;
  let refreshed = 0;
  // One refresh at a time: a read that waited on another's refresh then reads the cache it wrote.
  const refreshing = Semaphore.makeUnsafe(1);
  const cachedList = () => engine(["workspace", "list", "--json"], "30 seconds");
  const list = Effect.fn("AgentdWorkspaces.list")(function* () {
    if (refreshed === acted) return workspacesOf(yield* cachedList());
    return yield* refreshing.withPermits(1)(
      Effect.gen(function* () {
        const wanted = acted;
        if (refreshed >= wanted) return workspacesOf(yield* cachedList());
        const fresh = yield* engine(["workspace", "list", "--json", "--refresh"], "30 seconds");
        // An Engine without the flag refuses it; its list has no cache to skip.
        const refused =
          fresh.code !== 0 && (UNSUPPORTED.test(fresh.stderr) || UNSUPPORTED.test(fresh.stdout));
        if (fresh.code === 0 || refused) refreshed = wanted;
        return workspacesOf(refused ? yield* cachedList() : fresh);
      }),
    );
  });
  const defaults = Effect.fn("AgentdWorkspaces.defaults")(function* (
    timeout: Duration.Input = "30 seconds",
  ) {
    return workspaceDefaultsOf(yield* engine(["workspace", "defaults", "--json"], timeout));
  });
  const history = engine(["config", "history", "--json"], "30 seconds").pipe(
    Effect.map(settingsHistoryOf),
  );
  const lastGatewayChange = (shown: SettingsHistory) =>
    Clock.currentTimeMillis.pipe(Effect.map((now) => gatewayChangeOf(shown, now)));
  return {
    list,
    /** Every workspace this computer holds the key of; a saved one answers from Engine's record. */
    tasks: Effect.fn("AgentdWorkspaces.tasks")(function* () {
      const listed = yield* list();
      if (listed.state !== "listed") return [];
      const answers = yield* Effect.forEach(
        listed.workspaces.filter((workspace) => workspace.localKey),
        (workspace) =>
          engine(["workspace", "tasks", workspace.name, "--json"], "1 minute").pipe(
            Effect.map((output) => workspaceTasksOf(workspace.name, output)),
          ),
        { concurrency: 4 },
      );
      return answers.filter((answer) => answer !== null);
    }),
    /** Engine answers from its record and goes inside only when due; it never wakes one. */
    task: Effect.fn("AgentdWorkspaces.task")(function* ({ name, id }: AgentdWorkspaceTaskInput) {
      return workspaceTaskOf(
        id,
        yield* engine(["workspace", "task", name, id, "--json"], "1 minute"),
      );
    }),
    /** Wakes a saved workspace first, so it has open's time. */
    start: Effect.fn("AgentdWorkspaces.start")(function* (
      name: string,
      args: ReadonlyArray<string>,
    ) {
      return workspaceStartOf(name, yield* engine(args, "20 minutes"));
    }),
    defaults,
    /** Null when Engine doesn't answer. */
    gatewayHeld: Effect.gen(function* () {
      // Engine itself waits a minute for a gateway that doesn't answer.
      const read = yield* defaults("75 seconds");
      if (read.state !== "read") return null;
      const named = read.provider === "cloud" ? null : read.gateway;
      // It names no gateway while it opens on LibraOS Cloud, or can't use the key: its settings do.
      const gateway =
        named ?? gatewaySettingOf(yield* engine(["config", "get", "--json"], "30 seconds"));
      if (gateway === undefined) return null;
      const held: HeldGatewayKey = {
        origin: gateway === null ? null : (gatewayOriginOf(gateway) ?? gateway),
        // "none" beside a gateway is a key that gateway refuses, whoever set it.
        account:
          named === null || read.credential === "none" ? null : read.credential === "account",
        opensCloud: read.provider === "cloud",
      };
      return held;
    }).pipe(Effect.withSpan("AgentdWorkspaces.gatewayHeld")),
    gatewayChange: history.pipe(Effect.flatMap(lastGatewayChange)),
    gatewayKey: Effect.fn("AgentdWorkspaces.gatewayKey")(function* (
      input: GatewayKeyInput,
      account?: AccountKey,
    ): Effect.fn.Return<GatewayKeyChanged, AgentdError> {
      const refused = (message: string): GatewayKeyAnswer => ({
        kind: "error",
        error: { code: "failed", message },
      });
      if (input.action === "clear")
        return workspaceGatewayKeyOf(
          yield* engine(["workspace", "credential", "clear", "--json"], "30 seconds"),
          "",
        );
      // ws.ts turns a saved gateway into its address and key before it gets here.
      if (input.action === "use") return refused("Providers has no key saved for that gateway.");
      const origin = gatewayOriginOf(input.url);
      if (origin === null) return refused("Enter the gateway’s address, starting with https://.");
      const secret = input.key.trim();
      if (secret === "" || /[\r\n\0]/.test(secret))
        return refused("Paste the gateway key on one line.");
      const before = account === undefined ? null : yield* history;
      // Engine has no compare-and-set, so this is the last look at what the key would replace.
      const last = yield* lastGatewayChange(before);
      if (account !== undefined && (last?.pending === true || last?.id !== account.last?.id))
        return { ...refused("LibraOS Engine’s gateway key changed just now."), moved: true };
      const answer = workspaceGatewayKeyOf(
        yield* engine(
          [
            "workspace",
            "credential",
            "set",
            "--url",
            origin,
            ...(account === undefined ? [] : ["--account"]),
            "--json",
          ],
          "1 minute",
          `${secret}\n`,
        ),
        secret,
      );
      if (account === undefined || answer.kind !== "done") return answer;
      return { ...answer, change: onlyGatewayChange(before, yield* history) };
    }),
    /** Engine asks the gateway which keys still work, and goes inside only to put a new one in. */
    renewKey: Effect.fn("AgentdWorkspaces.renewKey")(function* (name: string) {
      return workspaceKeyOf(yield* engine(["workspace", "renew-key", name, "--json"], "2 minutes"));
    }),
    /** One connection to the workspace; called on a person's action only, never on a timer. */
    ports: Effect.fn("AgentdWorkspaces.ports")(function* (name: string) {
      return workspacePortsOf(yield* engine(["workspace", "ports", name, "--json"], "1 minute"));
    }),
    /**
     * A person's click only: Engine refuses the switch to an agent session or a worker. On with
     * `confirm`, the digest of the disclosure the person was shown, needs no terminal.
     */
    agentAccess: Effect.fn("AgentdWorkspaces.agentAccess")(function* ({
      name,
      on,
      confirm,
    }: AgentdWorkspaceAgentAccessInput) {
      const confirmed = on && confirm !== undefined ? ["--confirm", confirm] : [];
      return workspaceAgentAccessOf(
        yield* engine(
          ["workspace", "set", name, "agent-access", on ? "on" : "off", ...confirmed, "--json"],
          "30 seconds",
        ),
      );
    }),
    /** Read on the person's click to turn it on, never kept: Engine checks the digest then. */
    agentAccessDisclosure: Effect.fn("AgentdWorkspaces.agentAccessDisclosure")(function* ({
      name,
    }: AgentdWorkspaceAgentAccessDisclosureInput) {
      return workspaceAgentAccessDisclosureOf(
        yield* engine(
          ["workspace", "set", name, "agent-access", "--disclosure", "--json"],
          "30 seconds",
        ),
      );
    }),
    act: Effect.fn("AgentdWorkspaces.act")(function* ({
      name,
      action,
      limit,
      limits = [],
      repo,
    }: AgentdWorkspaceActionInput & { readonly action: keyof typeof ACTION_TIMEOUT }) {
      // Only the form of an Engine with `workspace defaults` sends a limit, so the flag is known.
      // `--repo` is older: an Engine with `workspace open --json` takes it.
      const flags =
        action === "open"
          ? [
              ...(repo === undefined ? [] : ["--repo", repo]),
              ...[...(limit === undefined ? [] : [limit]), ...limits].flatMap((each) => [
                each.per === "day" ? "--limit-per-day" : "--limit-per-month",
                String(each.usd),
              ]),
            ]
          : [];
      const answer = workspaceActionOf(
        yield* engine(["workspace", action, name, ...flags, "--json"], ACTION_TIMEOUT[action]),
      );
      acted += 1;
      return answer;
    }),
  };
};

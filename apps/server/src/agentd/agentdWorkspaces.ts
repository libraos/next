import {
  AgentdHandoffListJsonRow,
  AgentdWorkspaceErrorCode,
  AgentdWorkspaceName,
  AgentdWorkspaceRemains,
  AgentdWorkspaceState,
  type AgentdError,
  type AgentdStartTaskResult,
  type AgentdWorkspace,
  type AgentdWorkspaceActionInput,
  type AgentdWorkspaceActionResult,
  type AgentdWorkspaceError,
  type AgentdWorkspaces,
  type AgentdWorkspaceTasks,
} from "@t3tools/contracts";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { ProcessRunner } from "../processRunner.ts";
import { agentdTaskRow } from "./agentdJson.ts";

// An Engine before `workspace … --json` says so in these words.
export const UNSUPPORTED = /\bunknown (?:sub)?command\b|\bflag provided but not defined\b/i;

const isName = Schema.is(AgentdWorkspaceName);
const isState = Schema.is(AgentdWorkspaceState);
const isCode = Schema.is(AgentdWorkspaceErrorCode);
const isRemains = Schema.is(AgentdWorkspaceRemains);
const isRow = Schema.is(AgentdHandoffListJsonRow);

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
  };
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
  if (workspace !== null) return { kind: "workspace", workspace };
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
  ) {
    const command = yield* binary;
    return yield* runProcess({ command, args, timeout, maxOutputBytes: 1024 * 1024 }).pipe(
      Effect.orElseSucceed((): Output => ({ stdout: "", stderr: "", code: null })),
    );
  });
  const list = Effect.fn("AgentdWorkspaces.list")(function* () {
    return workspacesOf(yield* engine(["workspace", "list", "--json"], "30 seconds"));
  });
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
    /** Wakes a saved workspace first, so it has open's time. */
    start: Effect.fn("AgentdWorkspaces.start")(function* (
      name: string,
      args: ReadonlyArray<string>,
    ) {
      return workspaceStartOf(name, yield* engine(args, "20 minutes"));
    }),
    act: Effect.fn("AgentdWorkspaces.act")(function* ({
      name,
      action,
    }: AgentdWorkspaceActionInput) {
      return workspaceActionOf(
        yield* engine(["workspace", action, name, "--json"], ACTION_TIMEOUT[action]),
      );
    }),
  };
};

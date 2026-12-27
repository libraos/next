import {
  workspaceActions,
  workspaceBudget,
  workspaceCanOpen,
} from "@t3tools/client-runtime/agentd/workspaces";
import type {
  AgentdWorkspace,
  AgentdWorkspaceError,
  AgentdWorkspaces,
} from "@t3tools/contracts/agentd";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

const PRODUCT = "LibraOS Engine";

/** The phone saves and wakes; removing deletes a disk, so it stays on the computer. */
export type PhoneWorkspaceAction = "stop" | "wake";

export interface WorkspaceRowView {
  readonly name: string;
  readonly repo: string | null;
  readonly state: string;
  /** Spending against the limit, else the day's or month's spending; null when the gateway names none. */
  readonly spend: string | null;
  readonly spendWarn: boolean;
  readonly problem: string | null;
  readonly canOpen: boolean;
  /** Why the row offers no Open, or no actions at all. */
  readonly note: string | null;
  readonly actions: readonly PhoneWorkspaceAction[];
}

export type WorkspacesView =
  | { readonly kind: "loading" }
  | { readonly kind: "message"; readonly message: string; readonly warn: boolean }
  | {
      readonly kind: "list";
      readonly rows: readonly WorkspaceRowView[];
      /** What this connection may not do here, shown under the list. */
      readonly footer: string | null;
    };

export interface WorkspacesInput {
  /** The connection lacks the read scope the list needs; nothing is asked of Engine. */
  readonly readDenied: boolean;
  readonly list: AgentdWorkspaces | "loading" | "error";
  /** May save and wake (`agentd.workspaceAction`). */
  readonly canAct: boolean;
  /** May open a terminal (`agentd.workspaceSession`). */
  readonly canOpenTerminal: boolean;
  readonly locale: string;
}

function money(locale: string, currency: string, value: number): string {
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

function stateLabel(state: AgentdWorkspace["state"], resolve: MessageResolver): string {
  switch (state) {
    case "creating":
      return resolve(msg({ context: "state of a cloud workspace" })`Creating`);
    case "starting":
      return resolve(msg({ context: "state of a cloud workspace" })`Starting`);
    case "running":
      return resolve(msg({ context: "state of a cloud workspace" })`Running`);
    case "saving":
      return resolve(msg({ context: "state of a cloud workspace" })`Saving`);
    case "saved":
      return resolve(msg({ context: "state of a cloud workspace" })`Saved`);
    case "waking":
      return resolve(msg({ context: "state of a cloud workspace" })`Waking`);
    case "saved_at_limit":
      return resolve(msg("Saved at the spending limit"));
    case "unreachable":
      return resolve(msg("Not reachable"));
  }
}

function spendOf(workspace: AgentdWorkspace, locale: string, resolve: MessageResolver) {
  const cost = (value: number) => money(locale, workspace.currency, value);
  const budget = workspaceBudget(workspace);
  if (budget !== null) {
    const text =
      budget.period === "day"
        ? resolve(
            msg`${{ spent: cost(budget.spent) }} of the ${{ limit: cost(budget.limit) }} daily limit`,
          )
        : resolve(
            msg`${{ spent: cost(budget.spent) }} of the ${{ limit: cost(budget.limit) }} monthly limit`,
          );
    return { text, warn: budget.warn };
  }
  if (workspace.spentToday !== null)
    return { text: resolve(msg`${{ spent: cost(workspace.spentToday) }} today`), warn: false };
  if (workspace.spentMonth !== null)
    return { text: resolve(msg`${{ spent: cost(workspace.spentMonth) }} this month`), warn: false };
  return { text: null, warn: false };
}

/** Why a workspace's terminal can't be opened from here, or null when it can. */
function closedNote(workspace: AgentdWorkspace, resolve: MessageResolver): string | null {
  if (!workspace.localKey)
    return resolve(msg("Opened from another computer. Manage it from there."));
  switch (workspace.state) {
    case "running":
      return null;
    case "creating":
    case "starting":
    case "waking":
      return resolve(msg("It can be opened once it’s running."));
    case "saving":
      return resolve(msg("It’s being saved, so it can’t be opened."));
    case "saved":
      return resolve(msg("It’s saved. Wake it to open it."));
    case "saved_at_limit":
      return resolve(
        msg(
          "The gateway saved it at the spending limit. It can be woken once the limit allows more.",
        ),
      );
    case "unreachable":
      return resolve(msg("The gateway can’t reach it, so it can’t be opened."));
  }
}

function rowOf(
  workspace: AgentdWorkspace,
  input: WorkspacesInput,
  resolve: MessageResolver,
): WorkspaceRowView {
  const spend = spendOf(workspace, input.locale, resolve);
  const canOpen = workspaceCanOpen(workspace) && input.canOpenTerminal;
  return {
    name: workspace.name,
    repo: workspace.repo,
    state: stateLabel(workspace.state, resolve),
    spend: spend.text,
    spendWarn: spend.warn,
    problem: workspace.problem,
    canOpen,
    note: canOpen || workspaceCanOpen(workspace) ? null : closedNote(workspace, resolve),
    actions: input.canAct
      ? workspaceActions(workspace).filter(
          (action): action is PhoneWorkspaceAction => action === "stop" || action === "wake",
        )
      : [],
  };
}

/** Engine's refusal in plain words where the phone can say more than Engine's own message. */
export function workspaceErrorText(
  error: AgentdWorkspaceError,
  resolve: MessageResolver = m,
): string {
  if (error.code === "workspaces_unavailable")
    return resolve(msg("The connected Computing Gateway has workspaces turned off."));
  return error.message;
}

/** The LibraOS Engine screen's Workspaces section; opening and removing new ones stay on the computer. */
export function deriveWorkspaces(
  input: WorkspacesInput,
  resolve: MessageResolver = m,
): WorkspacesView {
  if (input.readDenied)
    return {
      kind: "message",
      warn: false,
      message: resolve(msg("This connection doesn’t have permission to see workspaces.")),
    };
  const { list } = input;
  if (list === "loading") return { kind: "loading" };
  if (list === "error")
    return {
      kind: "message",
      warn: true,
      message: resolve(msg`Couldn't read workspaces from ${{ product: PRODUCT }}.`),
    };
  if (list.state === "unsupported")
    return {
      kind: "message",
      warn: false,
      message: resolve(
        msg`This ${{ product: PRODUCT }} has no workspaces. Update it on your computer with ${{ command: "libraos-engine upgrade" }}.`,
      ),
    };
  if (list.state === "failed")
    return { kind: "message", warn: true, message: workspaceErrorText(list.error, resolve) };
  if (list.workspaces.length === 0)
    return {
      kind: "message",
      warn: false,
      message: resolve(msg("No workspaces. Open one in LibraOS Next on your computer.")),
    };
  const rows = list.workspaces.map((workspace) => rowOf(workspace, input, resolve));
  const footer =
    !input.canAct && !input.canOpenTerminal
      ? resolve(msg("This connection can’t open, save or wake workspaces."))
      : !input.canAct
        ? resolve(msg("This connection can’t save or wake workspaces."))
        : !input.canOpenTerminal
          ? resolve(msg("This connection can’t open a workspace’s terminal."))
          : null;
  return { kind: "list", rows, footer };
}

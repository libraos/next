import type { AgentdCloudPlanUsage, AgentdPlacement } from "@t3tools/contracts/agentd";
import type {
  LibraosCloudRoute,
  LibraosCloudRouteReason,
  LibraosCloudRouteSetting,
} from "@t3tools/contracts/libraosGateway";
import type { AgentdOfferGitHubRefusal } from "@t3tools/shared/agentdHandoffOffer";
import { msg } from "gt-react";

import { m, type MessageResolver } from "../../i18n/messages";

// Cloud-first routing as Hand to a worker shows it. LibraOS Engine decides where an automatic task
// runs and records why (route_reason); the app predicts the same from Console's route block and
// what it knows of the checkout, so the person sees where a task goes before Start.

/** Engine's codes for why an automatic task runs on this machine, and its refusal codes after. */
export const ROUTE_REASONS = [
  "not_signed_in",
  "account_unavailable",
  "route_off",
  "plan_past_due",
  "not_enabled",
  "suspended",
  "needs_local",
  "no_github_repo",
  "github_not_ready",
  "local_changes",
  "allowance_exhausted",
  "no_credit",
  "cloud_busy",
  "account_busy",
  "plan_limit_reached",
  "insufficient_credit",
  "member_limit",
  "continued",
] as const;
export type RouteReason = (typeof ROUTE_REASONS)[number];

/**
 * routing: Engine places tasks and Console sends a route block, so the account's setting decides.
 * legacy: an older Engine (no `--where`) or a Console with no route block (setting unknown, read as
 * this machine): the explicit cloud checkbox and the setting kept on this client, as before.
 */
export type RoutingMode = "routing" | "legacy";

export function routingMode(input: {
  /** Engine answered `--where` in its offer help; null while unknown. */
  readonly engineRouting: boolean | null | undefined;
  /** Console's route block; null or undefined when it sent none or isn't read. */
  readonly route: LibraosCloudRoute | null | undefined;
}): RoutingMode {
  return input.engineRouting === true && input.route != null ? "routing" : "legacy";
}

/**
 * Run tasks on as the app applies it. Settings writes the LibraOS sign-in's account; Engine routes
 * by its own Cloud Workers key's, which can be another account or a minute behind. This machine
 * from either wins. `otherAccount` is Engine's setting when the two differ.
 */
export function appliedRouteSetting(input: {
  readonly signedIn: LibraosCloudRouteSetting | null;
  readonly engine: LibraosCloudRouteSetting | null | undefined;
}): {
  readonly setting: LibraosCloudRouteSetting;
  readonly otherAccount: LibraosCloudRouteSetting | null;
} {
  const signedIn = input.signedIn ?? "local";
  const engine = input.engine ?? null;
  return {
    setting: signedIn === "auto" && engine !== "local" ? "auto" : "local",
    otherAccount: engine !== null && engine !== signedIn ? engine : null,
  };
}

/** Where the person asked a task to run: Engine decides (auto), or they chose one. */
export type TaskWhere = "auto" | "local" | "cloud";

/**
 * The dialog's starting choice: automatic with routing, else the setting kept on this client. A
 * LibraOS key that may not read its account's setting (missing_scope) starts on this machine.
 */
export function defaultTaskWhere(
  mode: RoutingMode,
  legacySetting: "local" | "cloud",
  asked?: "local" | "cloud",
  missingScope = false,
): TaskWhere {
  if (asked !== undefined) return asked;
  if (missingScope) return "local";
  return mode === "routing" ? "auto" : legacySetting;
}

export interface LocalChanges {
  /** Commits the branch has that GitHub doesn't. */
  readonly unpushed: boolean;
  /** Changes not committed, which nothing ever commits for the person. */
  readonly uncommitted: boolean;
}

/** The checkout's local changes from its Git status; null while the status is unknown. */
export function localChanges(
  git: {
    readonly hasWorkingTreeChanges: boolean;
    readonly hasUpstream?: boolean;
    readonly aheadCount?: number;
    readonly aheadOfDefaultCount?: number | undefined;
  } | null,
): LocalChanges | null {
  if (git === null) return null;
  const unpushed =
    git.hasUpstream === true
      ? (git.aheadCount ?? 0) > 0
      : git.hasUpstream === false
        ? (git.aheadOfDefaultCount ?? 0) > 0
        : false;
  return { unpushed, uncommitted: git.hasWorkingTreeChanges };
}

/**
 * What the dialog offers for local changes: push (unpushed commits only; Engine's `--push`),
 * commit (uncommitted changes: the person commits them, never the app), or nothing.
 */
export function pushChoice(changes: LocalChanges | null): "push" | "commit" | null {
  if (changes === null) return null;
  if (changes.uncommitted) return "commit";
  return changes.unpushed ? "push" : null;
}

export interface PlacementInput {
  readonly route: LibraosCloudRoute;
  /** Engine has a Cloud Workers key; null while unknown. */
  readonly cloudSignedIn: boolean | null;
  /** The checkout's GitHub repository; null when its origin isn't GitHub, undefined unknown. */
  readonly origin: string | null | undefined;
  /** GitHub connected, the App installed and push access; null while unknown or unchecked. */
  readonly githubReady: boolean | null;
  readonly changes: LocalChanges | null;
  /** The person chose Push and run in cloud. */
  readonly push: boolean;
  /** The task's worker is one a cloud job runs (Claude Code or Codex). */
  readonly cloudWorker: boolean;
  /** This account's cloud tasks still open here. */
  readonly runningCloudTasks: number;
}

export interface Placement {
  readonly placement: AgentdPlacement;
  readonly reason: RouteReason | null;
  readonly funding: "plan" | "credits" | null;
}

const ACCOUNT_REASONS: ReadonlySet<LibraosCloudRouteReason> = new Set([
  "route_off",
  "plan_past_due",
  "not_enabled",
  "suspended",
]);

const local = (reason: RouteReason): Placement => ({ placement: "local", reason, funding: null });

/**
 * Where Engine would place an automatic task, by its own steps in order (account, task, money,
 * capacity): the first that fails keeps it here. Engine decides at Start; this is the preview.
 */
export function predictPlacement(input: PlacementInput): Placement {
  const { route } = input;
  // 1. The account.
  if (input.cloudSignedIn === false) return local("not_signed_in");
  if (route.setting === "local") return local("route_off");
  if (!route.eligible && route.reason !== null && ACCOUNT_REASONS.has(route.reason))
    return local(route.reason);
  if (!route.eligible && route.reason === null) return local("not_enabled");
  // 2. The task.
  if (!input.cloudWorker) return local("needs_local");
  if (input.origin === null) return local("no_github_repo");
  if (input.githubReady === false) return local("github_not_ready");
  if (input.changes?.uncommitted === true) return local("local_changes");
  if (input.changes?.unpushed === true && !input.push) return local("local_changes");
  // 3. Money: Console's own reason, else the funding's (a Console sending no funding names it).
  const exhausted = route.funding === "plan" ? "allowance_exhausted" : "no_credit";
  if (!route.eligible)
    return local(
      route.reason === "no_credit" ||
        route.reason === "member_limit" ||
        route.reason === "allowance_exhausted"
        ? route.reason
        : exhausted,
    );
  if (route.funding === "plan" && route.availableNowPercent === 0)
    return local("allowance_exhausted");
  // 4. Capacity.
  if (route.busy) return local("cloud_busy");
  if (route.maxRunning !== null && input.runningCloudTasks >= route.maxRunning)
    return local("account_busy");
  return { placement: "cloud", reason: null, funding: route.funding ?? "plan" };
}

/**
 * An automatic task's budget: one the person chose, as chosen even when it equals the default,
 * else only the minutes of the default, so the cloud cap is the account's own (Engine's default
 * or Console's suggestion) and a task kept here still has its time limit.
 */
export function autoTaskBudget(chosen: string, fallback: string): string {
  if (chosen.trim() !== "") return chosen.trim();
  const minutes = /^(\d{1,4})m(?:,|$)/.exec(fallback)?.[1];
  return minutes === undefined ? fallback : `${minutes}m`;
}

/** Reasons that mean the plan's allowance or the credits ran out: the allowance prompt's. */
export function isMoneyReason(reason: string | null | undefined): boolean {
  return (
    reason === "allowance_exhausted" ||
    reason === "plan_limit_reached" ||
    reason === "no_credit" ||
    reason === "insufficient_credit"
  );
}

export interface RouteReasonOptions {
  /** When the allowance comes back, formatted. */
  readonly until?: string | null;
  /** github_not_ready's cause, when Engine named it. */
  readonly github?: AgentdOfferGitHubRefusal | null;
}

/**
 * A route reason in plain words, as a task row or the dialog shows it after the placement;
 * null for a code this app doesn't know.
 */
export function routeReasonText(
  reason: string | null | undefined,
  options: RouteReasonOptions = {},
  resolve: MessageResolver = m,
): string | null {
  switch (reason) {
    case "not_signed_in":
      return resolve(msg("Cloud Workers aren’t set up"));
    case "account_unavailable":
      return resolve(msg("couldn’t check your LibraOS account"));
    case "route_off":
      return resolve(msg("Run tasks on is set to this machine"));
    case "plan_past_due":
      return resolve(msg("plan payment past due"));
    case "not_enabled":
      return resolve(msg("Cloud Workers aren’t available to your account yet"));
    case "suspended":
      return resolve(msg("account suspended"));
    case "needs_local":
      return resolve(msg("this task needs this machine"));
    case "no_github_repo":
      return resolve(msg("not a GitHub repository"));
    case "github_not_ready":
      // Console's not_found: GitHub is connected, but the App can't see the repository.
      return options.github === "not_found" || options.github === "app_not_installed"
        ? resolve(msg("the GitHub App isn’t installed on this repository"))
        : resolve(msg("GitHub isn’t connected for this repository"));
    case "local_changes":
      return resolve(msg("changes not on GitHub"));
    case "allowance_exhausted":
    case "plan_limit_reached":
      return options.until
        ? resolve(msg`allowance used until ${{ until: options.until }}`)
        : resolve(msg("plan allowance used up"));
    case "no_credit":
    case "insufficient_credit":
      return resolve(msg("not enough credits"));
    case "member_limit":
      return resolve(msg("your limit on your team’s plan is reached"));
    case "cloud_busy":
      return resolve(msg("Cloud Workers are busy"));
    case "account_busy":
      return resolve(msg("your plan’s cloud tasks are all running"));
    case "continued":
      return resolve(msg("continued from a cloud task"));
    default:
      return null;
  }
}

/** Where a task runs, in a word: Cloud Worker or This machine. */
export function placementLabel(placement: AgentdPlacement, resolve: MessageResolver = m): string {
  return placement === "cloud" ? resolve(msg("Cloud Worker")) : resolve(msg("This machine"));
}

/**
 * The dialog's top line: "Cloud Worker · plan allowance", "Cloud Worker · credits" or
 * "This machine · allowance used until …".
 */
export function placementLine(
  placement: Placement,
  options: RouteReasonOptions = {},
  resolve: MessageResolver = m,
): string {
  const where = placementLabel(placement.placement, resolve);
  const why =
    placement.placement === "cloud"
      ? placement.funding === "credits"
        ? resolve(msg("credits"))
        : placement.funding === "plan"
          ? resolve(msg("plan allowance"))
          : null
      : routeReasonText(placement.reason, options, resolve);
  return why === null ? where : `${where} · ${why}`;
}

export interface AllowanceWindow {
  readonly name: "5h" | "7d" | "month";
  /** RFC 3339; null when Engine didn't say. */
  readonly resetsAt: string | null;
}

/**
 * The plan window that holds the allowance back: of the used-up windows, the one that resets last
 * (the allowance is back only then), else the fullest, else the month.
 */
export function allowanceWindow(
  plan: AgentdCloudPlanUsage | null | undefined,
): AllowanceWindow | null {
  if (plan == null) return null;
  const windows = plan.windows ?? [];
  const full = windows.filter((window) => window.usedPercent >= 100);
  const latest = full.toSorted(
    (a, b) => Date.parse(b.resetsAt ?? "") - Date.parse(a.resetsAt ?? ""),
  );
  const chosen = latest[0] ?? windows.toSorted((a, b) => b.usedPercent - a.usedPercent)[0] ?? null;
  if (chosen !== null) return { name: chosen.name, resetsAt: chosen.resetsAt };
  return plan.monthEndsAt === null ? null : { name: "month", resetsAt: plan.monthEndsAt };
}

/**
 * The allowance prompt's key: one per plan window (5-hour or monthly, by when it resets), else one
 * per calendar month for an account without a plan (credits only).
 */
export function allowancePromptKey(window: AllowanceWindow | null, now: Date): string {
  if (window !== null && window.resetsAt !== null) return `${window.name}:${window.resetsAt}`;
  return `month:${now.toISOString().slice(0, 7)}`;
}

/** The prompt shows once per window: for a money reason, and not for the window last shown. */
export function shouldShowAllowancePrompt(
  reason: string | null | undefined,
  key: string,
  lastShown: string,
): boolean {
  return isMoneyReason(reason) && key !== lastShown;
}

/**
 * The account is on no plan: Cloud Workers, when on, are paid from credits. Not said to a team
 * member, whose team pays and whose answer has no credits of theirs.
 */
export function paidFromCredits(
  credits: { readonly plan: unknown; readonly member?: true } | null | undefined,
): boolean {
  return credits != null && credits.member !== true && credits.plan === null;
}

/** An automatic cloud task that ran out of budget can go on on this machine. */
export function canContinueLocally(row: {
  readonly placement?: AgentdPlacement | undefined;
  readonly routeWhere?: string | undefined;
  readonly cloudState?: string | null;
  readonly state: string;
}): boolean {
  return (
    row.placement === "cloud" &&
    row.routeWhere === "auto" &&
    row.state === "done" &&
    row.cloudState === "budget_exceeded"
  );
}

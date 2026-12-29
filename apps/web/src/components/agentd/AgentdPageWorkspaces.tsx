import {
  AgentdGitHubRepository,
  type AgentdWorkspace,
  type AgentdWorkspaceActionInput,
  type AgentdWorkspaceActionResult,
  type AgentdWorkspaceCredentialItem,
  type AgentdWorkspaceDefaults,
  type AgentdWorkspaceError,
  type AgentdWorkspaceLimit,
} from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { workspaceCheckoutScript } from "@t3tools/shared/agentdWorkspaceCheckout";
import { useAtomValue } from "@effect/atom-react";
import * as Schema from "effect/Schema";
import {
  workspaceActions,
  workspaceBudget,
  workspaceCanOpen,
  workspacePollMs,
} from "@t3tools/client-runtime/agentd/workspaces";
import { useLocation } from "@tanstack/react-router";
import { ChevronDownIcon, PlusIcon } from "lucide-react";
import { T, useGT, useLocale, Var } from "gt-react";
import { useEffect, useState, type ReactNode } from "react";

import {
  agentdEnvironment,
  useAgentdCloudSetup,
  useAgentdWorkspaceDefaults,
  useAgentdWorkspaces,
} from "../../lib/agentdState";
import { cn } from "../../lib/utils";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { useAmountsHidden, useReasonText } from "./amounts";
import { AgentdLoading, AgentdReadError, AgentdSection } from "./AgentdPageReads";
import { libraosConsoleUrl } from "./libraosConsole";
import { ExternalLink } from "./LibraosCredits";
import { LibraosAccountNeeded, useLibraosSignedOut } from "./LibraosSignIn";
import {
  AgentdSavedWorkspaceMachine,
  AgentdWorkspaceAccess,
  WorkspaceDetails,
  WorkspaceError,
  WorkspacesOffText,
} from "./AgentdWorkspaceAccess";
import { WorkspaceAgentAccessRow } from "./AgentdWorkspaceAgentAccess";
import { AgentdWorkspaceCleanupNotice, GatewayKeyLeftText } from "./AgentdWorkspaceCleanupNotice";
import type { CredentialChange } from "./AgentdWorkspaceCredentials";
import { useWorkspaceSource, WorkspaceSourceLine } from "./AgentdWorkspaceSource";
import { useMachineOwnerName } from "./cloudAccounts";
import { standingOf, workspacePlace } from "./cloudRun.logic";
import { useModalReturnDirectory } from "./taskPlan";
import { isRegisteredAgain, pairAfterWake, wakeOnce } from "./workspaceConnect";
import { setGitHubSignIn } from "./workspaceGitHub";
import { workspaceGitHubHash } from "./WorkspaceGitHubSignIn";

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const isRepository = Schema.is(AgentdGitHubRepository);

type OpenOptions = Pick<AgentdWorkspaceActionInput, "limit" | "copyGithub" | "repo">;

/** The GitHub OWNER/REPO of the project (or unsent chat) the page opened over, when it has one. */
function useProjectRepository(environmentId: EnvironmentId): string | null {
  const cwd = useModalReturnDirectory(environmentId);
  return useAgentdCloudSetup(cwd, environmentId, false).data?.project ?? null;
}

type Acting = { readonly name: string; readonly action: AgentdWorkspaceActionInput["action"] };
/** The repository's checkout inside: `pending` waits for a GitHub sign-in there. */
type Checkout = {
  readonly name: string;
  readonly repo: string;
  readonly state: "pending" | "running" | "done" | AgentdWorkspaceError;
};
/** The last action's answer, with the action. */
type Outcome = { readonly action: Acting["action"]; readonly result: AgentdWorkspaceActionResult };

/** The Engine page's workspaces: open one, see its state and spending, save, wake or remove it. */
export function AgentdPageWorkspaces({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const list = useAgentdWorkspaces(environmentId);
  const defaultsQuery = useAgentdWorkspaceDefaults(environmentId);
  const defaults = defaultsQuery.data?.state === "read" ? defaultsQuery.data : null;
  // Nothing here can open one; another gateway's key still can.
  const workspacesOff = defaults?.reason === "workspaces_unavailable";
  // Another gateway's key opens workspaces too; only with no key at all is the account needed.
  const needsAccount =
    useLibraosSignedOut(environmentId) && (defaults === null || defaults.credential === "none");
  const { source, refreshAccount } = useWorkspaceSource(environmentId, defaults);
  // Engine names nothing to open with: the form would only be a list of fields that can't be sent.
  const noSource = defaults?.reason === "no_credential";
  const allowed = useAtomValue(agentdEnvironment.workspaceAction.permissionAtom(environmentId));
  const run = useAtomCommand(agentdEnvironment.workspaceAction, { reportFailure: false });
  const projectRepository = useProjectRepository(environmentId);
  const [acting, setActing] = useState<Acting | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const data = list.data;
  const workspaces = data?.state === "listed" ? data.workspaces : [];
  const pollMs = workspacePollMs(workspaces, acting !== null);
  const refresh = list.refresh;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the gateway changes a workspace's state and spending on its own; poll Engine's cached view.
  useEffect(() => {
    const timer = window.setInterval(refresh, pollMs);
    return () => window.clearInterval(timer);
  }, [refresh, pollMs]);

  if (data?.state === "unsupported") return null;

  async function act(name: string, action: Acting["action"], options: OpenOptions = {}) {
    if (!allowed || acting !== null) return;
    setActing({ name, action });
    setOutcome(null);
    setCheckout(null);
    const command = async () => {
      const answer = await run({ environmentId, input: { name, action, ...options } });
      if (isRegisteredAgain(answer)) await pairAfterWake(environmentId, name);
      return answer;
    };
    const result = await (action === "wake" ? wakeOnce(name, command) : command());
    setActing(null);
    // Another one of this name has no sign-in yet.
    if (action === "rm") setGitHubSignIn(environmentId, name, null);
    if (action === "open" && result._tag === "Success")
      setCheckout(checkoutAfterOpen(result.value));
    setOutcome({
      action,
      result:
        result._tag === "Success"
          ? result.value
          : {
              kind: "error",
              error: { code: "failed", message: gt`LibraOS Engine didn’t finish the command.` },
            },
    });
    refresh();
  }

  async function checkOut(name: string, repo: string) {
    if (!allowed || acting !== null) return;
    setActing({ name, action: "checkout" });
    setCheckout({ name, repo, state: "running" });
    const result = await run({ environmentId, input: { name, action: "checkout", repo } });
    setActing(null);
    setCheckout({
      name,
      repo,
      state:
        result._tag === "Success" && result.value.kind === "checked_out"
          ? "done"
          : result._tag === "Success" && result.value.kind === "error"
            ? result.value.error
            : { code: "failed", message: gt`LibraOS Engine didn’t finish the command.` },
    });
  }

  function credentialUpdated(
    { name, repo }: AgentdWorkspace,
    item: AgentdWorkspaceCredentialItem,
    action: CredentialChange,
  ) {
    if (item !== "github-token" || action === "clear") return;
    if (repo !== null && isRepository(repo)) void checkOut(name, repo);
    setOutcome((now) =>
      now !== null &&
      now.result.kind === "workspace" &&
      now.result.workspace.name === name &&
      now.result.toSet !== undefined
        ? {
            ...now,
            result: {
              ...now.result,
              toSet: now.result.toSet.filter((entry) => entry.item !== "github"),
            },
          }
        : now,
    );
  }

  const opened =
    outcome?.result.kind === "workspace"
      ? { action: outcome.action, result: outcome.result }
      : null;
  const openedWorkspace =
    opened === null
      ? undefined
      : workspaces.find(
          (workspace) =>
            workspace.name === opened.result.workspace.name &&
            workspace.localKey === opened.result.workspace.localKey,
        );

  return (
    <AgentdSection id="agentd-workspaces" title={<T>Cloud workspaces</T>}>
      {needsAccount ? (
        <div className="mb-3">
          <LibraosAccountNeeded
            environmentId={environmentId}
            reason={
              <T>
                A workspace is a machine in the cloud that keeps running while this computer is off.
                LibraOS runs it for your account.
              </T>
            }
          />
        </div>
      ) : null}
      {list.error !== null ? (
        needsAccount ? null : (
          <AgentdReadError error={list.error} />
        )
      ) : data === null ? (
        <AgentdLoading />
      ) : data.state === "failed" && !needsAccount ? (
        <WorkspaceError error={data.error} />
      ) : (
        <div className="space-y-3 text-sm">
          {workspacesOff ? (
            <p className="text-muted-foreground">
              <WorkspacesOffText />
            </p>
          ) : null}
          {workspaces.length === 0 ? (
            workspacesOff || needsAccount ? null : (
              <p className="text-muted-foreground">
                <T>
                  A workspace is a machine in the cloud with LibraOS Engine inside it. It keeps
                  running when this computer sleeps, and it’s billed by the hour up to its spending
                  limit.
                </T>
              </p>
            )
          ) : (
            <ul className="space-y-2">
              {workspaces.map((workspace, index) => (
                <WorkspaceCard
                  key={workspace.localKey ? workspace.name : `${workspace.name}:${index}`}
                  environmentId={environmentId}
                  workspace={workspace}
                  acting={
                    workspace.localKey && acting?.name === workspace.name ? acting.action : null
                  }
                  disabled={!allowed || acting !== null}
                  onAct={(action) =>
                    action === "rm" ? setRemoving(workspace.name) : void act(workspace.name, action)
                  }
                  onChanged={refresh}
                  onCredentialUpdated={(item, action) => credentialUpdated(workspace, item, action)}
                  checkout={
                    workspace.localKey && checkout?.name === workspace.name ? checkout : null
                  }
                  onCheckOut={checkOut}
                  opened={workspace === openedWorkspace ? opened : null}
                />
              ))}
            </ul>
          )}
          {outcome === null || openedWorkspace !== undefined ? null : (
            <>
              <WorkspaceOutcome outcome={outcome} />
              {checkout === null ? null : (
                <CheckoutNote
                  checkout={checkout}
                  disabled={!allowed || acting !== null}
                  onCheckOut={checkOut}
                />
              )}
            </>
          )}
          {allowed && source !== null ? (
            <WorkspaceSourceLine
              environmentId={environmentId}
              source={source}
              onChanged={() => {
                refreshAccount();
                defaultsQuery.refresh();
              }}
            />
          ) : null}
          {!allowed || workspacesOff || noSource ? null : workspaces.length === 0 ||
            adding ||
            acting?.action === "open" ? (
            <OpenWorkspace
              taken={workspaces.map((workspace) => workspace.name)}
              opening={acting?.action === "open" ? acting.name : null}
              disabled={acting !== null}
              defaults={defaults}
              repository={projectRepository}
              onOpen={(name, options) => {
                setAdding(false);
                void act(name, "open", options);
              }}
              onCancel={workspaces.length === 0 ? undefined : () => setAdding(false)}
            />
          ) : (
            <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
              <PlusIcon />
              <T>New cloud workspace</T>
            </Button>
          )}
        </div>
      )}
      <AgentdWorkspaceCleanupNotice
        environmentId={environmentId}
        workspaces={workspaces.map((workspace) => workspace.name)}
      />
      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>
                Remove the workspace <Var>{removing}</Var>?
              </T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                Its machine and disk are deleted, with any work not pushed. Saved snapshots, pushed
                branches and pull requests, usage records, and credentials copied into it until you
                revoke them stay.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                const name = removing;
                setRemoving(null);
                if (name !== null) void act(name, "rm");
              }}
            >
              <T>Remove</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </AgentdSection>
  );
}

function money(locale: string, currency: string, value: number) {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(value);
}

function StateLabel({ state }: { readonly state: AgentdWorkspace["state"] }) {
  switch (state) {
    case "creating":
      return <T>Creating</T>;
    case "starting":
      return <T>Starting</T>;
    case "running":
      return <T>Running</T>;
    case "saving":
      return <T>Saving</T>;
    case "saved":
      return <T>Saved</T>;
    case "waking":
      return <T>Waking</T>;
    case "saved_at_limit":
      return <T>Saved at the spending limit</T>;
    case "unreachable":
      return <T>Not reachable</T>;
  }
}

/** Green while it runs, amber while it changes or waits at its limit, red when it can't be reached. */
const STATE_DOT: Record<AgentdWorkspace["state"], string> = {
  creating: "bg-warning",
  starting: "bg-warning",
  running: "bg-success",
  saving: "bg-warning",
  saved: "bg-muted-foreground/50",
  waking: "bg-warning",
  saved_at_limit: "bg-warning",
  unreachable: "bg-destructive",
};

function Stat({ label, children }: { readonly label: ReactNode; readonly children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{children}</dd>
    </div>
  );
}

function WorkspaceCard({
  environmentId,
  workspace,
  acting,
  disabled,
  onAct,
  onChanged,
  onCredentialUpdated,
  opened,
  checkout,
  onCheckOut,
}: {
  readonly environmentId: EnvironmentId;
  readonly workspace: AgentdWorkspace;
  readonly acting: AgentdWorkspaceActionInput["action"] | null;
  readonly disabled: boolean;
  readonly onAct: (action: AgentdWorkspaceActionInput["action"]) => void;
  readonly onChanged: () => void;
  readonly onCredentialUpdated: (
    item: AgentdWorkspaceCredentialItem,
    action: CredentialChange,
  ) => void;
  /** This page's open or wake of it: what was filled in and what Engine still lists to set. */
  readonly opened: OpenedOutcome | null;
  readonly checkout: Checkout | null;
  readonly onCheckOut: (name: string, repo: string) => Promise<void>;
}) {
  const locale = useLocale();
  const gt = useGT();
  const amountsHidden = useAmountsHidden();
  const reasonText = useReasonText();
  const cost = (value: number) => money(locale, workspace.currency, value);
  const budget = workspaceBudget(workspace);
  const spentPercent =
    budget === null
      ? 0
      : budget.limit === 0
        ? 100
        : Math.min(100, (budget.spent / budget.limit) * 100);
  const spentShare = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 0,
  }).format(spentPercent / 100);
  const standing = standingOf(workspace);
  const owner = workspace.connectedWith?.email;
  const ownerName = useMachineOwnerName(workspace);
  const ownerLabel = ownerName === null ? owner : `${owner} (${ownerName})`;
  const others = standing === "others" && owner !== undefined;
  const noKey = !others && workspace.unmanaged === "no_key";
  // Engine can't change it with what it holds now, and trying to remove it ends its connection. One
  // its gateway doesn't know, whose owner nobody told, can still be taken off the list.
  const unavailable = others || noKey;
  const actions = unavailable ? [] : workspaceActions(workspace);
  const atGitHub = useLocation({
    select: ({ hash }) => workspace.localKey && hash === workspaceGitHubHash(workspace.name),
  });
  const [openShown, setOpen] = useState<boolean | null>(null);
  const open = openShown ?? atGitHub;
  const running = !unavailable && workspaceCanOpen(workspace);
  // The row carries Save, Wake and Remove; the name opens what is left: access and credentials.
  const expandable = running || (actions.length > 0 && workspace.agentAccess !== undefined);
  const button = (action: AgentdWorkspaceActionInput["action"]) => (
    <Button
      type="button"
      size="xs"
      variant={action === "rm" ? "destructive" : "outline"}
      disabled={disabled}
      onClick={() => onAct(action)}
    >
      <ActionLabel action={action} busy={acting === action} />
    </Button>
  );
  const details = (
    <>
      {workspace.agentAccess === undefined ? null : (
        <WorkspaceAgentAccessRow
          environmentId={environmentId}
          name={workspace.name}
          agentAccess={workspace.agentAccess}
          onChanged={onChanged}
        />
      )}
    </>
  );
  return (
    <li className="space-y-2 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden
            className={cn("size-2 shrink-0 rounded-full", STATE_DOT[workspace.state])}
          />
          {!expandable ? (
            <span className="font-medium">{workspace.name}</span>
          ) : (
            <button
              type="button"
              aria-expanded={open}
              className="inline-flex items-center gap-1 rounded-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              onClick={() => setOpen(!open)}
            >
              {workspace.name}
              <ChevronDownIcon className={open ? "size-3.5 rotate-180" : "size-3.5"} />
            </button>
          )}
          {workspace.repo === null ? null : (
            <span className="truncate text-muted-foreground">{workspace.repo}</span>
          )}
        </p>
        <div className="flex items-center gap-2">
          <p role="status" className="text-muted-foreground">
            <StateLabel state={workspace.state} />
          </p>
          {actions.includes("wake") ? button("wake") : null}
          {actions.includes("stop") ? button("stop") : null}
          {actions.includes("rm") ? button("rm") : null}
        </div>
      </div>
      {amountsHidden ? null : (
        <dl className="flex flex-wrap gap-x-8 gap-y-2">
          <Stat label={<T>While running</T>}>
            {workspace.pricePerHour === null ? (
              <T>The gateway hasn’t named a price.</T>
            ) : (
              <T>
                <Var>{cost(workspace.pricePerHour)}</Var> an hour
              </T>
            )}
          </Stat>
          {workspace.spentToday === null ? null : (
            <Stat label={<T>Today</T>}>{cost(workspace.spentToday)}</Stat>
          )}
          {workspace.spentMonth === null ? null : (
            <Stat label={<T>This month</T>}>{cost(workspace.spentMonth)}</Stat>
          )}
        </dl>
      )}
      {budget === null ? null : (
        <div className="space-y-1">
          <div
            role="meter"
            aria-valuemin={0}
            aria-valuemax={amountsHidden ? 100 : budget.limit}
            aria-valuenow={
              amountsHidden ? Math.round(spentPercent) : Math.min(budget.spent, budget.limit)
            }
            aria-label={gt`Spending against the limit`}
            className="h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <div
              className={budget.warn ? "h-full bg-warning" : "h-full bg-primary"}
              style={{
                width: `${spentPercent}%`,
              }}
            />
          </div>
          <p className={budget.warn ? "text-warning-foreground" : "text-muted-foreground"}>
            {amountsHidden ? (
              budget.period === "day" ? (
                <T>
                  <Var>{spentShare}</Var> of the daily limit used
                </T>
              ) : (
                <T>
                  <Var>{spentShare}</Var> of the monthly limit used
                </T>
              )
            ) : budget.period === "day" ? (
              <T>
                <Var>{cost(budget.spent)}</Var> of the <Var>{cost(budget.limit)}</Var> daily limit
              </T>
            ) : (
              <T>
                <Var>{cost(budget.spent)}</Var> of the <Var>{cost(budget.limit)}</Var> monthly limit
              </T>
            )}
          </p>
        </div>
      )}
      {workspace.state === "saved_at_limit" ? (
        <p>
          <T>
            The gateway saved it when the spending limit was reached. Its disk is kept; wake it once
            the limit allows more, or raise the limit in Engine’s config.toml.
          </T>
        </p>
      ) : null}
      {/* Engine's problem for one opened elsewhere, or that it has no key for, is said below. */}
      {workspace.problem === null || !workspace.localKey || unavailable ? null : (
        <p className="text-destructive">{reasonText(workspace.problem)}</p>
      )}
      {workspace.localKey ? null : (
        <p className="text-muted-foreground">
          <T>Opened from another computer or another LibraOS Engine. Manage it from there.</T>
        </p>
      )}
      {others ? (
        <p className="text-muted-foreground">
          <T>
            It belongs to another LibraOS account, <Var>{ownerLabel}</Var>. Sign in to that account
            to use it.
          </T>
        </p>
      ) : null}
      {noKey && workspace.localKey ? (
        <p className="text-muted-foreground">
          <T>
            LibraOS Engine has no key for it now. Sign in to the LibraOS account that opened it, or
            set its gateway again in Settings → Workspaces.
          </T>
        </p>
      ) : null}
      {workspace.openedBy === "agent" ? (
        <p className="text-muted-foreground">
          <T>Opened by an AI session.</T>
        </p>
      ) : null}
      {opened === null || unavailable ? null : <OpenedNotes opened={opened} />}
      {checkout === null || unavailable ? null : (
        <CheckoutNote checkout={checkout} disabled={disabled} onCheckOut={onCheckOut} />
      )}
      {running ? (
        <AgentdWorkspaceAccess
          environmentId={environmentId}
          name={workspace.name}
          onCredentialUpdated={onCredentialUpdated}
          open={open}
          atGitHub={atGitHub}
          details={details}
          removing={acting === "rm"}
        />
      ) : (
        <>
          {workspace.localKey && !unavailable ? (
            <AgentdSavedWorkspaceMachine
              environmentId={environmentId}
              name={workspace.name}
              removing={acting === "rm"}
            />
          ) : null}
          {expandable && open ? (
            <WorkspaceDetails name={workspace.name}>{details}</WorkspaceDetails>
          ) : null}
        </>
      )}
    </li>
  );
}

function ActionLabel({
  action,
  busy,
}: {
  readonly action: AgentdWorkspaceActionInput["action"];
  readonly busy: boolean;
}): ReactNode {
  if (action === "stop")
    return busy ? (
      <T>Saving…</T>
    ) : (
      <T context="verb: save a cloud workspace, keeping its disk">Save</T>
    );
  if (action === "wake")
    return busy ? <T>Waking…</T> : <T context="verb: start a saved cloud workspace again">Wake</T>;
  if (action === "checkout") return <T>Checking out…</T>;
  if (action === "rm")
    return busy ? <T>Removing…</T> : <T context="verb: delete a cloud workspace">Remove</T>;
  return busy ? <T>Opening…</T> : <T context="verb: create and start a cloud workspace">Open</T>;
}

function OpenWorkspace({
  taken,
  opening,
  disabled,
  defaults,
  repository,
  onOpen,
  onCancel,
}: {
  readonly taken: ReadonlyArray<string>;
  readonly opening: string | null;
  readonly disabled: boolean;
  /** Null for an Engine that can't say: the form asks for a name and Engine's own limit applies. */
  readonly defaults: WorkspaceDefaults | null;
  /** The current project's GitHub repository, offered until the person types another. */
  readonly repository: string | null;
  readonly onOpen: (name: string, options: OpenOptions) => void;
  /** Set when the list already has a workspace: the form was asked for and can be put away. */
  readonly onCancel?: (() => void) | undefined;
}) {
  const gt = useGT();
  const locale = useLocale();
  const amountsHidden = useAmountsHidden();
  const [name, setName] = useState(() => (taken.includes("dev") ? "" : "dev"));
  const [typedRepo, setTypedRepo] = useState<string | null>(null);
  const repo = (typedRepo ?? repository ?? "").trim();
  const repoValid = repo === "" || isRepository(repo);
  // Unticked until the person ticks it: a token is never copied on a default.
  const [bringGithub, setBringGithub] = useState(false);
  const here = defaults?.here ?? null;
  const githubAccount = here?.githubAccount ?? null;
  // The person's own entry; until they type, the default Engine would use is shown.
  const [typed, setTyped] = useState<string | null>(null);
  const [chosenPer, setChosenPer] = useState<AgentdWorkspaceLimit["per"] | null>(null);
  const per =
    chosenPer ??
    (defaults?.limitPerDay == null && defaults?.limitPerMonth != null ? "month" : "day");
  const suggested = per === "day" ? defaults?.limitPerDay : defaults?.limitPerMonth;
  const amount = typed ?? (suggested == null ? "" : String(suggested));
  const usd = /^\d+(\.\d{1,2})?$/.test(amount) ? Number(amount) : null;
  const limit = usd !== null && usd > 0 && usd <= 100_000 ? { per, usd } : null;
  const blocked = defaults !== null && !defaults.canOpen;
  const price = amountsHidden ? null : (defaults?.pricePerHour ?? null);
  const available = amountsHidden ? null : (defaults?.availableUsd ?? null);
  const valid =
    NAME.test(name) &&
    !taken.includes(name) &&
    !blocked &&
    repoValid &&
    (defaults === null || limit !== null);
  const periods = { day: gt`a day`, month: gt`a month` };
  if (opening !== null)
    return (
      <p role="status" className="text-muted-foreground">
        <T>
          Opening <Var>{opening}</Var>. Starting the machine and LibraOS Engine inside it takes a
          few minutes.
        </T>
      </p>
    );
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid || disabled) return;
        onOpen(name, {
          ...(limit === null ? {} : { limit }),
          ...(repo === "" ? {} : { repo }),
          ...(bringGithub && githubAccount !== null ? { copyGithub: true } : {}),
        });
      }}
    >
      <div className="space-y-1">
        <Label htmlFor="agentd-workspace-name">
          <T>New workspace</T>
        </Label>
        <Input
          id="agentd-workspace-name"
          size="sm"
          value={name}
          onChange={(event) => setName(event.target.value.toLowerCase())}
          aria-invalid={name !== "" && (!NAME.test(name) || taken.includes(name))}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="agentd-workspace-repo">
          <T>Repository to check out (optional)</T>
        </Label>
        <Input
          id="agentd-workspace-repo"
          size="sm"
          placeholder="owner/repo"
          value={typedRepo ?? repository ?? ""}
          onChange={(event) => setTypedRepo(event.target.value)}
          aria-invalid={!repoValid}
        />
      </div>
      {defaults === null ? null : (
        <div className="space-y-1">
          <Label htmlFor="agentd-workspace-limit">
            <T>
              Spending limit (<Var>{defaults.currency}</Var>)
            </T>
          </Label>
          <div className="flex gap-2">
            <Input
              id="agentd-workspace-limit"
              size="sm"
              inputMode="decimal"
              className="w-24"
              value={amount}
              onChange={(event) => setTyped(event.target.value.trim())}
              aria-invalid={amount !== "" && limit === null}
            />
            <Select
              value={per}
              items={periods}
              onValueChange={(next) => {
                if (next !== "day" && next !== "month") return;
                setChosenPer(next);
                setTyped(null);
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Spending limit period`}>
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {Object.entries(periods).map(([key, label]) => (
                  <SelectItem key={key} value={key}>
                    {label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        </div>
      )}
      <Button type="submit" size="sm" disabled={!valid || disabled}>
        <T>Open workspace</T>
      </Button>
      {onCancel === undefined ? null : (
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          <T>Cancel</T>
        </Button>
      )}
      {defaults === null ? null : (
        <p className="basis-full text-muted-foreground">
          {price === null ? null : (
            <T>
              <Var>{money(locale, defaults.currency, price)}</Var> an hour while running
            </T>
          )}
          {price === null || available === null ? null : " · "}
          {available === null ? null : (
            <T>
              <Var>{money(locale, defaults.currency, available)}</Var> available
            </T>
          )}
          {price === null && available === null ? null : ". "}
          {workspacePlace(defaults)?.kind === "gateway" ? (
            <>
              <T>
                On your own gateway, model use counts towards the limit as well as machine time.
              </T>{" "}
            </>
          ) : null}
          <T>At the limit the workspace is saved and its disk is kept.</T>
        </p>
      )}
      {here !== null && here.gitName !== "" && here.gitEmail !== "" ? (
        <p className="basis-full text-muted-foreground">
          <T>
            Commits inside use <Var>{here.gitName}</Var> &lt;<Var>{here.gitEmail}</Var>&gt; from
            this computer, unless LibraOS Console gives the workspace its own.
          </T>
        </p>
      ) : null}
      {githubAccount === null ? null : (
        <div className="basis-full space-y-1">
          <div className="flex items-center gap-2">
            <Checkbox
              id="agentd-workspace-github"
              checked={bringGithub}
              aria-describedby="agentd-workspace-github-note"
              onCheckedChange={(checked) => setBringGithub(checked)}
            />
            <Label htmlFor="agentd-workspace-github">
              <T>
                Bring GitHub sign-in (<Var>{githubAccount}</Var>) into this workspace
              </T>
            </Label>
          </div>
          <p id="agentd-workspace-github-note" className="text-muted-foreground">
            <T>
              Its token works for tasks inside until you remove it there or remove the workspace.
            </T>
          </p>
        </div>
      )}
      {blocked ? <CantOpen reason={defaults.reason} /> : null}
      {repoValid ? null : (
        <p className="basis-full text-muted-foreground">
          <T>Enter the repository as OWNER/REPO, or leave it empty.</T>
        </p>
      )}
      {name !== "" && !NAME.test(name) ? (
        <p className="basis-full text-muted-foreground">
          <T>Use lowercase letters, digits and hyphens, starting with a letter or digit.</T>
        </p>
      ) : null}
    </form>
  );
}

type WorkspaceDefaults = Extract<AgentdWorkspaceDefaults, { state: "read" }>;
type Opened = Extract<AgentdWorkspaceActionResult, { kind: "workspace" }>;
type OpenedOutcome = { readonly action: Acting["action"]; readonly result: Opened };

/** After an open: what was filled in from this computer, and what Engine still lists to set. */
function OpenedNotes({ opened: { result: opened } }: { readonly opened: OpenedOutcome }) {
  const toSet = opened.toSet ?? [];
  return (
    <div className="space-y-2">
      {(opened.filled ?? []).map((filled) =>
        filled.error === null ? (
          <p key={filled.item} role="status" className="text-muted-foreground">
            {filled.item === "git-identity" ? (
              <T>Git identity set from this computer.</T>
            ) : (
              <T>GitHub sign-in brought in.</T>
            )}
          </p>
        ) : (
          <div key={filled.item}>
            <p className="text-destructive">
              {filled.item === "git-identity" ? (
                <T>Couldn’t set the git identity inside. Set it from Credentials in its details.</T>
              ) : (
                <T>
                  Couldn’t bring the GitHub sign-in in. Try again from Credentials in its details.
                </T>
              )}
            </p>
            <WorkspaceError error={filled.error} />
          </div>
        ),
      )}
      {toSet.length === 0 ? null : (
        <section className="space-y-2 rounded-md border border-border p-3">
          <h4 className="font-medium">
            <T>Still to set inside</T>
          </h4>
          <ul className="space-y-2">
            {toSet.map((entry) => (
              <li key={entry.item} className="space-y-1">
                <p>{entry.reason}</p>
                <ToSetCommands entry={entry} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ToSetCommands({ entry }: { readonly entry: NonNullable<Opened["toSet"]>[number] }) {
  const places = (["here", "inside"] as const).filter((where) =>
    entry.commands.some((command) => command.where === where),
  );
  return places.map((where) => {
    const commands = entry.commands.filter((command) => command.where === where);
    const several = commands.length > 1;
    return (
      <div key={where} className="space-y-1">
        <p className="text-muted-foreground">
          {where === "here" ? (
            several && entry.oneOf ? (
              <T>Any one of these, on this computer:</T>
            ) : (
              <T>On this computer:</T>
            )
          ) : several && entry.oneOf ? (
            <T>Any one of these, in the workspace’s Terminal:</T>
          ) : (
            <T>In the workspace’s Terminal:</T>
          )}
        </p>
        {commands.map((command) => (
          <code
            key={command.command}
            className="block break-all rounded bg-muted px-2 py-1 font-mono text-xs"
          >
            {command.command}
          </code>
        ))}
      </div>
    );
  });
}

function CantOpen({ reason }: { readonly reason: WorkspaceDefaults["reason"] }) {
  return (
    <p role="alert" className="basis-full text-destructive">
      {reason === "eula_not_accepted" ? (
        <T>Accept LibraOS Engine’s agreement first: set up LibraOS Engine on this page.</T>
      ) : reason === "budget_exceeded" ? (
        <T>There’s no room left under your budget to run a workspace.</T>
      ) : (
        <T>LibraOS Engine says a workspace can’t be opened now.</T>
      )}
    </p>
  );
}

function WorkspaceOutcome({ outcome: { action, result: outcome } }: { readonly outcome: Outcome }) {
  const gt = useGT();
  if (outcome.kind === "error") return <WorkspaceError error={outcome.error} />;
  // Shown on the workspace's card once the list has it.
  if (outcome.kind === "workspace") return <OpenedNotes opened={{ action, result: outcome }} />;
  // Its CheckoutNote says it. A key is never asked for on this page.
  if (outcome.kind === "checked_out" || outcome.kind === "key") return null;
  const keysLeft = outcome.gatewayKeysLeft ?? [];
  return (
    <div role="status" className="space-y-1">
      <p>
        {!outcome.gatewayConfirmed ? (
          <T>
            Removed <Var>{outcome.name}</Var> from this computer, but the gateway didn’t confirm. It
            may still be running and billed: check your LibraOS account.
          </T>
        ) : keysLeft.length > 0 ? (
          <T>
            Removed <Var>{outcome.name}</Var>.
          </T>
        ) : (
          <T>
            Removed <Var>{outcome.name}</Var>. The gateway confirmed it holds nothing more of it.
          </T>
        )}
      </p>
      {keysLeft.map((left, index) => (
        <p
          key={`${left.keyName} ${left.hint ?? index}`}
          className="flex flex-wrap items-center gap-x-2 text-destructive"
        >
          <span className="min-w-0 wrap-anywhere">
            <GatewayKeyLeftText workspace={outcome.name} left={left} />
          </span>
          <ExternalLink href={libraosConsoleUrl("/api-keys")}>{gt`Open API keys`}</ExternalLink>
        </p>
      ))}
    </div>
  );
}

/**
 * Engine clones the repository at open only with a GitHub sign-in inside, and then lists GitHub to
 * set. Next's server checks it out once it brought one in.
 */
function checkoutAfterOpen(result: AgentdWorkspaceActionResult): Checkout | null {
  if (result.kind !== "workspace") return null;
  const { name, repo } = result.workspace;
  if (repo === null || !isRepository(repo)) return null;
  if (result.checkout !== undefined) return { name, repo, state: result.checkout.error ?? "done" };
  const skipped = (result.toSet ?? []).some((entry) => entry.item === "github");
  return skipped ? { name, repo, state: "pending" } : null;
}

function CheckoutNote({
  checkout: { name, repo, state },
  disabled,
  onCheckOut,
}: {
  readonly checkout: Checkout;
  readonly disabled: boolean;
  readonly onCheckOut: (name: string, repo: string) => Promise<void>;
}) {
  if (state === "running")
    return (
      <p role="status">
        <T>
          Checking <Var>{repo}</Var> out in <Var>{name}</Var>…
        </T>
      </p>
    );
  if (state === "done")
    return (
      <p role="status" className="text-muted-foreground">
        <T>
          <Var>{repo}</Var> is checked out in <Var>{name}</Var>.
        </T>
      </p>
    );
  const button = (label: ReactNode) => (
    <Button
      type="button"
      size="xs"
      variant="outline"
      disabled={disabled}
      onClick={() => void onCheckOut(name, repo)}
    >
      {label}
    </Button>
  );
  if (state === "pending")
    return (
      <div role="status" className="space-y-2">
        <p>
          <T>
            <Var>{repo}</Var> isn’t checked out in <Var>{name}</Var> yet: GitHub isn’t signed in
            inside it. Sign in to GitHub under Credentials and it’s checked out right after. If you
            signed in another way, choose Check out.
          </T>
        </p>
        {button(<T context="verb: clone the repository into a cloud workspace">Check out</T>)}
      </div>
    );
  return (
    <div className="space-y-2">
      <p className="text-destructive">
        <T>
          Couldn’t check <Var>{repo}</Var> out in <Var>{name}</Var>.
        </T>
      </p>
      <WorkspaceError error={state} />
      {button(<T>Try again</T>)}
      <p className="text-muted-foreground">
        <T>Or run this in the workspace’s Terminal:</T>
      </p>
      <code className="block wrap-anywhere rounded-md bg-muted px-2 py-1 text-foreground">
        {workspaceCheckoutScript(repo)}
      </code>
    </div>
  );
}

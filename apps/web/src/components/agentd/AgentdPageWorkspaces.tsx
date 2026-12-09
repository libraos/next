import {
  AgentdGitHubRepository,
  type AgentdWorkspace,
  type AgentdWorkspaceActionInput,
  type AgentdWorkspaceActionResult,
  type AgentdWorkspaceCredentialItem,
  type AgentdWorkspaceDefaults,
  type AgentdWorkspaceLimit,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Schema from "effect/Schema";
import { ChevronDownIcon } from "lucide-react";
import { T, useGT, useLocale, Var } from "gt-react";
import { useEffect, useState, type ReactNode } from "react";

import {
  agentdEnvironment,
  useAgentdCloudSetup,
  useAgentdWorkspaceDefaults,
  useAgentdWorkspaces,
} from "../../lib/agentdState";
import { getAppModalReturnThreadTarget } from "../sidebar/mainAppLocation";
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
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { AgentdLoading, AgentdReadError, AgentdSection } from "./AgentdPageReads";
import {
  AgentdWorkspaceAccess,
  DetailRow,
  WorkspaceDetails,
  WorkspaceError,
} from "./AgentdWorkspaceAccess";
import { AgentdWorkspaceGateway } from "./AgentdWorkspaceGateway";
import { useTaskDirectory } from "./taskPlan";
import { workspaceActions, workspaceBudget, workspacePollMs } from "./workspaces.logic";

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const isRepository = Schema.is(AgentdGitHubRepository);

type OpenOptions = { readonly limit?: AgentdWorkspaceLimit; readonly repo?: string };

/** The GitHub OWNER/REPO of the project the page was opened over, when it has one. */
function useProjectRepository(environmentId: EnvironmentId): string | null {
  const previous = getAppModalReturnThreadTarget();
  const { cwd } = useTaskDirectory(
    previous?.kind === "server" && previous.threadRef.environmentId === environmentId
      ? previous.threadRef
      : null,
  );
  return useAgentdCloudSetup(cwd, environmentId, false).data?.project ?? null;
}

type Acting = { readonly name: string; readonly action: AgentdWorkspaceActionInput["action"] };
/** The last action's answer, with the action: only an open says whether Engine cloned the repo. */
type Outcome = { readonly action: Acting["action"]; readonly result: AgentdWorkspaceActionResult };

/** The Engine page's workspaces: open one, see its state and spending, save, wake or remove it. */
export function AgentdPageWorkspaces({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const list = useAgentdWorkspaces(environmentId);
  const defaultsQuery = useAgentdWorkspaceDefaults(environmentId);
  const defaults = defaultsQuery.data?.state === "read" ? defaultsQuery.data : null;
  const allowed = useAtomValue(agentdEnvironment.workspaceAction.permissionAtom(environmentId));
  const run = useAtomCommand(agentdEnvironment.workspaceAction, { reportFailure: false });
  const projectRepository = useProjectRepository(environmentId);
  const [acting, setActing] = useState<Acting | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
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
    const result = await run({ environmentId, input: { name, action, ...options } });
    setActing(null);
    setOutcome({
      action,
      result:
        result._tag === "Success"
          ? result.value
          : {
              kind: "error",
              error: { code: "failed", message: gt("LibraOS Engine didn’t finish the command.") },
            },
    });
    refresh();
  }

  // Wake's sign-in step is stale once GitHub is set again inside; open's still names the clone.
  function credentialUpdated(name: string, item: AgentdWorkspaceCredentialItem) {
    setOutcome((now) =>
      item === "github-token" &&
      now?.action === "wake" &&
      now.result.kind === "workspace" &&
      now.result.workspace.name === name
        ? null
        : now,
    );
  }

  return (
    <AgentdSection id="agentd-workspaces" title={<T>Workspaces</T>}>
      {list.error !== null ? (
        <AgentdReadError error={list.error} />
      ) : data === null ? (
        <AgentdLoading />
      ) : data.state === "failed" ? (
        <WorkspaceError error={data.error} />
      ) : (
        <div className="space-y-3 text-sm">
          {workspaces.length === 0 ? (
            <p className="text-muted-foreground">
              <T>
                A workspace is a machine in the cloud with LibraOS Engine inside it. It keeps
                running when this computer sleeps, and it’s billed by the hour up to its spending
                limit.
              </T>
            </p>
          ) : (
            <ul className="space-y-2">
              {workspaces.map((workspace) => (
                <WorkspaceCard
                  key={workspace.name}
                  environmentId={environmentId}
                  workspace={workspace}
                  acting={acting?.name === workspace.name ? acting.action : null}
                  disabled={!allowed || acting !== null}
                  onAct={(action) =>
                    action === "rm" ? setRemoving(workspace.name) : void act(workspace.name, action)
                  }
                  onCredentialUpdated={(item) => credentialUpdated(workspace.name, item)}
                />
              ))}
            </ul>
          )}
          {outcome === null ? null : <WorkspaceOutcome outcome={outcome} />}
          {allowed && defaults !== null ? (
            <AgentdWorkspaceGateway
              environmentId={environmentId}
              defaults={defaults}
              onChanged={defaultsQuery.refresh}
            />
          ) : null}
          {allowed ? (
            <OpenWorkspace
              taken={workspaces.map((workspace) => workspace.name)}
              opening={acting?.action === "open" ? acting.name : null}
              disabled={acting !== null}
              defaults={defaults}
              repository={projectRepository}
              onOpen={(name, options) => void act(name, "open", options)}
            />
          ) : null}
        </div>
      )}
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

function WorkspaceCard({
  environmentId,
  workspace,
  acting,
  disabled,
  onAct,
  onCredentialUpdated,
}: {
  readonly environmentId: EnvironmentId;
  readonly workspace: AgentdWorkspace;
  readonly acting: AgentdWorkspaceActionInput["action"] | null;
  readonly disabled: boolean;
  readonly onAct: (action: AgentdWorkspaceActionInput["action"]) => void;
  readonly onCredentialUpdated: (item: AgentdWorkspaceCredentialItem) => void;
}) {
  const locale = useLocale();
  const gt = useGT();
  const cost = (value: number) => money(locale, workspace.currency, value);
  const budget = workspaceBudget(workspace);
  const actions = workspaceActions(workspace);
  const [open, setOpen] = useState(false);
  const running = workspace.state === "running" && workspace.localKey;
  const button = (action: AgentdWorkspaceActionInput["action"]) => (
    <Button
      type="button"
      size="xs"
      variant={action === "rm" ? "destructive-outline" : "outline"}
      disabled={disabled}
      onClick={() => onAct(action)}
    >
      <ActionLabel action={action} busy={acting === action} />
    </Button>
  );
  // A machine left idle is saved by the gateway, so Save is a detail; Wake is how a saved one is used.
  const details = (
    <>
      {actions.includes("stop") ? (
        <DetailRow
          title={<T>Save</T>}
          note={<T>Stops the machine and keeps its disk. Wake it to go on.</T>}
        >
          {button("stop")}
        </DetailRow>
      ) : null}
      {actions.includes("rm") ? (
        <DetailRow
          title={<T>Remove</T>}
          note={<T>Deletes the machine and its disk, with any work not pushed.</T>}
        >
          {button("rm")}
        </DetailRow>
      ) : null}
    </>
  );
  return (
    <li className="space-y-2 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p>
          {actions.length === 0 ? (
            <span className="font-medium">{workspace.name}</span>
          ) : (
            <button
              type="button"
              aria-expanded={open}
              className="inline-flex items-center gap-1 rounded-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              onClick={() => setOpen((shown) => !shown)}
            >
              {workspace.name}
              <ChevronDownIcon className={open ? "size-3.5 rotate-180" : "size-3.5"} />
            </button>
          )}
          {workspace.repo === null ? null : (
            <span className="text-muted-foreground"> · {workspace.repo}</span>
          )}
        </p>
        <p role="status" className="text-muted-foreground">
          <StateLabel state={workspace.state} />
        </p>
      </div>
      <p className="text-muted-foreground">
        {workspace.pricePerHour === null ? (
          <T>The gateway hasn’t named a price.</T>
        ) : (
          <T>
            <Var>{cost(workspace.pricePerHour)}</Var> an hour while running
          </T>
        )}
        {workspace.spentToday === null ? null : (
          <>
            {" · "}
            <T>
              <Var>{cost(workspace.spentToday)}</Var> today
            </T>
          </>
        )}
        {workspace.spentMonth === null ? null : (
          <>
            {" · "}
            <T>
              <Var>{cost(workspace.spentMonth)}</Var> this month
            </T>
          </>
        )}
      </p>
      {budget === null ? null : (
        <div className="space-y-1">
          <div
            role="meter"
            aria-valuemin={0}
            aria-valuemax={budget.limit}
            aria-valuenow={Math.min(budget.spent, budget.limit)}
            aria-label={gt("Spending against the limit")}
            className="h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <div
              className={budget.warn ? "h-full bg-warning" : "h-full bg-primary"}
              style={{
                width: `${budget.limit === 0 ? 100 : Math.min(100, (budget.spent / budget.limit) * 100)}%`,
              }}
            />
          </div>
          <p className={budget.warn ? "text-warning-foreground" : "text-muted-foreground"}>
            {budget.period === "day" ? (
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
      {/* Engine's problem for one opened elsewhere says what the sentence below does. */}
      {workspace.problem === null || !workspace.localKey ? null : (
        <p className="text-destructive">{workspace.problem}</p>
      )}
      {workspace.localKey ? null : (
        <p className="text-muted-foreground">
          <T>Opened from another computer or another LibraOS Engine. Manage it from there.</T>
        </p>
      )}
      {running ? (
        <AgentdWorkspaceAccess
          environmentId={environmentId}
          name={workspace.name}
          onCredentialUpdated={onCredentialUpdated}
          open={open}
          details={details}
        />
      ) : actions.length === 0 ? null : (
        <>
          {actions.includes("wake") ? (
            <div className="flex flex-wrap gap-2">{button("wake")}</div>
          ) : null}
          {open ? <WorkspaceDetails name={workspace.name}>{details}</WorkspaceDetails> : null}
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
}: {
  readonly taken: ReadonlyArray<string>;
  readonly opening: string | null;
  readonly disabled: boolean;
  /** Null for an Engine that can't say: the form asks for a name and Engine's own limit applies. */
  readonly defaults: WorkspaceDefaults | null;
  /** The current project's GitHub repository, offered until the person types another. */
  readonly repository: string | null;
  readonly onOpen: (name: string, options: OpenOptions) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [name, setName] = useState(() => (taken.includes("dev") ? "" : "dev"));
  const [typedRepo, setTypedRepo] = useState<string | null>(null);
  const repo = (typedRepo ?? repository ?? "").trim();
  const repoValid = repo === "" || isRepository(repo);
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
  const valid =
    NAME.test(name) &&
    !taken.includes(name) &&
    !blocked &&
    repoValid &&
    (defaults === null || limit !== null);
  const periods = { day: gt("a day"), month: gt("a month") };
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
        if (valid && !disabled)
          onOpen(name, {
            ...(limit === null ? {} : { limit }),
            ...(repo === "" ? {} : { repo }),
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
              <SelectTrigger size="sm" aria-label={gt("Spending limit period")}>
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
      {defaults === null ? null : (
        <p className="basis-full text-muted-foreground">
          {defaults.pricePerHour === null ? (
            <T>The gateway hasn’t named a price.</T>
          ) : (
            <T>
              <Var>{money(locale, defaults.currency, defaults.pricePerHour)}</Var> an hour while
              running
            </T>
          )}
          {defaults.availableUsd === null ? null : (
            <>
              {" · "}
              <T>
                <Var>{money(locale, defaults.currency, defaults.availableUsd)}</Var> available
              </T>
            </>
          )}
          {". "}
          <T>At the limit the workspace is saved and its disk is kept.</T>
        </p>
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

function CantOpen({ reason }: { readonly reason: WorkspaceDefaults["reason"] }) {
  return (
    <p role="alert" className="basis-full text-destructive">
      {reason === "no_credential" ? (
        <T>Save a gateway key above to open a workspace.</T>
      ) : reason === "eula_not_accepted" ? (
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
  if (outcome.kind === "error") return <WorkspaceError error={outcome.error} />;
  if (outcome.kind === "workspace") {
    const { name, repo } = outcome.workspace;
    if (repo === null || !isRepository(repo) || outcome.toSet?.includes("github") !== true)
      return null;
    // Engine clones the repository at open only with a GitHub sign-in inside, and says the sign-in
    // is still to set; its words of how to clone it by hand are text only. A woken disk keeps the
    // checkout it had, which Engine doesn't report.
    return action === "open" ? (
      <PendingCheckout name={name} repo={repo} />
    ) : (
      <GitHubSignInNeeded name={name} />
    );
  }
  return (
    <p role="status">
      {outcome.gatewayConfirmed ? (
        <T>
          Removed <Var>{outcome.name}</Var>. The gateway confirmed it holds nothing more of it.
        </T>
      ) : (
        <T>
          Removed <Var>{outcome.name}</Var> from this computer, but the gateway didn’t confirm. It
          may still be running and billed: check your LibraOS account.
        </T>
      )}
    </p>
  );
}

/**
 * `workspace setup --repo` registers the checkout and makes Claude Code trust it, and, with
 * core#1836, adds it to `[sync] repos`; `repo add` alone left Start and PR delivery refused.
 */
function checkoutCommand(repo: string): string {
  const dir = `src/${repo.slice(repo.indexOf("/") + 1)}`;
  return `test -d ${dir} || gh repo clone ${repo} ${dir} && libraos-engine workspace setup --repo ${dir}`;
}

function GitHubSignInNeeded({ name }: { readonly name: string }) {
  return (
    <p role="status">
      <T>
        GitHub isn’t signed in inside <Var>{name}</Var>. Set GitHub under Credentials, or run gh
        auth login in Terminal.
      </T>
    </p>
  );
}

function PendingCheckout({ name, repo }: { readonly name: string; readonly repo: string }) {
  return (
    <div role="status" className="space-y-1">
      <p>
        <T>
          <Var>{repo}</Var> isn’t checked out in <Var>{name}</Var> yet: GitHub isn’t signed in
          inside it, so LibraOS Engine couldn’t clone it. A task there can’t start until it is.
        </T>
      </p>
      <p className="text-muted-foreground">
        <T>
          Set GitHub under Credentials, or run gh auth login in Terminal. Then run this in Terminal:
          it clones the repository if it isn’t there yet and sets it up so a worker can start in it.
          It’s safe to run again.
        </T>
      </p>
      <code className="block wrap-anywhere rounded-md bg-muted px-2 py-1 text-foreground">
        {checkoutCommand(repo)}
      </code>
    </div>
  );
}

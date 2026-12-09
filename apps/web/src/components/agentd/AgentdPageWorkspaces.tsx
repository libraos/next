import type {
  AgentdWorkspace,
  AgentdWorkspaceActionInput,
  AgentdWorkspaceActionResult,
  AgentdWorkspaceDefaults,
  AgentdWorkspaceLimit,
  EnvironmentId,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { ChevronDownIcon } from "lucide-react";
import { T, useGT, useLocale, Var } from "gt-react";
import { useEffect, useState, type ReactNode } from "react";

import {
  agentdEnvironment,
  useAgentdWorkspaceDefaults,
  useAgentdWorkspaces,
} from "../../lib/agentdState";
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
import { AgentdLoading, AgentdReadError, AgentdSection } from "./AgentdPageReads";
import {
  AgentdWorkspaceAccess,
  DetailRow,
  WorkspaceDetails,
  WorkspaceError,
  WorkspacesOffText,
} from "./AgentdWorkspaceAccess";
import { WorkspaceAgentAccessRow } from "./AgentdWorkspaceAgentAccess";
import { AgentdWorkspaceGateway } from "./AgentdWorkspaceGateway";
import { workspaceActions, workspaceBudget, workspacePollMs } from "./workspaces.logic";

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

type Acting = { readonly name: string; readonly action: AgentdWorkspaceActionInput["action"] };

/** The Engine page's workspaces: open one, see its state and spending, save, wake or remove it. */
export function AgentdPageWorkspaces({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const list = useAgentdWorkspaces(environmentId);
  const defaultsQuery = useAgentdWorkspaceDefaults(environmentId);
  const defaults = defaultsQuery.data?.state === "read" ? defaultsQuery.data : null;
  // Nothing here can open one; another gateway's key still can.
  const workspacesOff = defaults?.reason === "workspaces_unavailable";
  const allowed = useAtomValue(agentdEnvironment.workspaceAction.permissionAtom(environmentId));
  const run = useAtomCommand(agentdEnvironment.workspaceAction, { reportFailure: false });
  const [acting, setActing] = useState<Acting | null>(null);
  const [outcome, setOutcome] = useState<AgentdWorkspaceActionResult | null>(null);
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

  async function act(
    name: string,
    action: Acting["action"],
    options: Pick<AgentdWorkspaceActionInput, "limit" | "copyGithub"> = {},
  ) {
    if (!allowed || acting !== null) return;
    setActing({ name, action });
    setOutcome(null);
    const result = await run({ environmentId, input: { name, action, ...options } });
    setActing(null);
    setOutcome(
      result._tag === "Success"
        ? result.value
        : {
            kind: "error",
            error: { code: "failed", message: gt("LibraOS Engine didn’t finish the command.") },
          },
    );
    refresh();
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
          {workspacesOff ? (
            <p className="text-muted-foreground">
              <WorkspacesOffText />
            </p>
          ) : null}
          {workspaces.length === 0 ? (
            workspacesOff ? null : (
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
                  onChanged={refresh}
                  opened={
                    outcome?.kind === "workspace" && outcome.workspace.name === workspace.name
                      ? outcome
                      : null
                  }
                />
              ))}
            </ul>
          )}
          {outcome === null ||
          (outcome.kind === "workspace" &&
            workspaces.some((workspace) => workspace.name === outcome.workspace.name)) ? null : (
            <WorkspaceOutcome outcome={outcome} />
          )}
          {allowed && defaults !== null ? (
            <AgentdWorkspaceGateway
              environmentId={environmentId}
              defaults={defaults}
              onChanged={defaultsQuery.refresh}
            />
          ) : null}
          {allowed && !workspacesOff ? (
            <OpenWorkspace
              taken={workspaces.map((workspace) => workspace.name)}
              opening={acting?.action === "open" ? acting.name : null}
              disabled={acting !== null}
              defaults={defaults}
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
  onChanged,
  opened,
}: {
  readonly environmentId: EnvironmentId;
  readonly workspace: AgentdWorkspace;
  readonly acting: AgentdWorkspaceActionInput["action"] | null;
  readonly disabled: boolean;
  readonly onAct: (action: AgentdWorkspaceActionInput["action"]) => void;
  readonly onChanged: () => void;
  /** This page's open of it: what was filled in and what Engine still lists to set. */
  readonly opened: Opened | null;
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
      {workspace.agentAccess === undefined ? null : (
        <WorkspaceAgentAccessRow
          environmentId={environmentId}
          name={workspace.name}
          agentAccess={workspace.agentAccess}
          onChanged={onChanged}
        />
      )}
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
      {workspace.problem === null ? null : <p className="text-destructive">{workspace.problem}</p>}
      {workspace.localKey ? null : (
        <p className="text-muted-foreground">
          <T>Opened from another computer. Manage it from there.</T>
        </p>
      )}
      {workspace.openedBy === "agent" ? (
        <p className="text-muted-foreground">
          <T>Opened by an AI session.</T>
        </p>
      ) : null}
      {opened === null ? null : <OpenedNotes opened={opened} />}
      {running ? (
        <AgentdWorkspaceAccess
          environmentId={environmentId}
          name={workspace.name}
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
  onOpen,
}: {
  readonly taken: ReadonlyArray<string>;
  readonly opening: string | null;
  readonly disabled: boolean;
  /** Null for an Engine that can't say: the form asks for a name and Engine's own limit applies. */
  readonly defaults: WorkspaceDefaults | null;
  readonly onOpen: (
    name: string,
    options: Pick<AgentdWorkspaceActionInput, "limit" | "copyGithub">,
  ) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [name, setName] = useState(() => (taken.includes("dev") ? "" : "dev"));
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
  const valid =
    NAME.test(name) && !taken.includes(name) && !blocked && (defaults === null || limit !== null);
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
        if (!valid || disabled) return;
        onOpen(name, {
          ...(limit === null ? {} : { limit }),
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
          aria-invalid={name !== "" && !valid}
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

/** After an open: what was filled in from this computer, and what Engine still lists to set. */
function OpenedNotes({ opened }: { readonly opened: Opened }) {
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

function WorkspaceOutcome({ outcome }: { readonly outcome: AgentdWorkspaceActionResult }) {
  if (outcome.kind === "error") return <WorkspaceError error={outcome.error} />;
  // Shown on the workspace's card once the list has it.
  if (outcome.kind === "workspace") return <OpenedNotes opened={outcome} />;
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

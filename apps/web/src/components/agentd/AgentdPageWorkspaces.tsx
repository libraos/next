import type {
  AgentdWorkspace,
  AgentdWorkspaceActionInput,
  AgentdWorkspaceActionResult,
  AgentdWorkspaceError,
  EnvironmentId,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT, useLocale, Var } from "gt-react";
import { useEffect, useState, type ReactNode } from "react";

import { agentdEnvironment, useAgentdWorkspaces } from "../../lib/agentdState";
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
import { AgentdLoading, AgentdReadError, AgentdSection } from "./AgentdPageReads";
import { workspaceActions, workspaceBudget, workspacePollMs } from "./workspaces.logic";

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

type Acting = { readonly name: string; readonly action: AgentdWorkspaceActionInput["action"] };

/** The Engine page's workspaces: open one, see its state and spending, save, wake or remove it. */
export function AgentdPageWorkspaces({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const list = useAgentdWorkspaces(environmentId);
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

  async function act(name: string, action: Acting["action"]) {
    if (!allowed || acting !== null) return;
    setActing({ name, action });
    setOutcome(null);
    const result = await run({ environmentId, input: { name, action } });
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
          {workspaces.length === 0 ? (
            <p className="text-muted-foreground">
              <T>
                A workspace is a machine in the cloud with LibraOS Engine inside it. It keeps
                running when this computer sleeps, and it’s billed by the hour up to the spending
                limit set in Engine.
              </T>
            </p>
          ) : (
            <ul className="space-y-2">
              {workspaces.map((workspace) => (
                <WorkspaceCard
                  key={workspace.name}
                  workspace={workspace}
                  acting={acting?.name === workspace.name ? acting.action : null}
                  disabled={!allowed || acting !== null}
                  onAct={(action) =>
                    action === "rm" ? setRemoving(workspace.name) : void act(workspace.name, action)
                  }
                />
              ))}
            </ul>
          )}
          {outcome === null ? null : <WorkspaceOutcome outcome={outcome} />}
          {allowed ? (
            <OpenWorkspace
              taken={workspaces.map((workspace) => workspace.name)}
              opening={acting?.action === "open" ? acting.name : null}
              disabled={acting !== null}
              onOpen={(name) => void act(name, "open")}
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
  workspace,
  acting,
  disabled,
  onAct,
}: {
  readonly workspace: AgentdWorkspace;
  readonly acting: AgentdWorkspaceActionInput["action"] | null;
  readonly disabled: boolean;
  readonly onAct: (action: AgentdWorkspaceActionInput["action"]) => void;
}) {
  const locale = useLocale();
  const gt = useGT();
  const cost = (value: number) => money(locale, workspace.currency, value);
  const budget = workspaceBudget(workspace);
  const actions = workspaceActions(workspace);
  return (
    <li className="space-y-2 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p>
          <span className="font-medium">{workspace.name}</span>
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
      {actions.length === 0 ? null : (
        <div className="flex flex-wrap gap-2">
          {actions.map((action) => (
            <Button
              key={action}
              type="button"
              size="xs"
              variant={action === "rm" ? "ghost" : "outline"}
              disabled={disabled}
              onClick={() => onAct(action)}
            >
              <ActionLabel action={action} busy={acting === action} />
            </Button>
          ))}
        </div>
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
  onOpen,
}: {
  readonly taken: ReadonlyArray<string>;
  readonly opening: string | null;
  readonly disabled: boolean;
  readonly onOpen: (name: string) => void;
}) {
  const [name, setName] = useState(() => (taken.includes("dev") ? "" : "dev"));
  const valid = NAME.test(name) && !taken.includes(name);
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
        if (valid && !disabled) onOpen(name);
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
      <Button type="submit" size="sm" disabled={!valid || disabled}>
        <T>Open workspace</T>
      </Button>
      {name !== "" && !NAME.test(name) ? (
        <p className="basis-full text-muted-foreground">
          <T>Use lowercase letters, digits and hyphens, starting with a letter or digit.</T>
        </p>
      ) : null}
    </form>
  );
}

function WorkspaceOutcome({ outcome }: { readonly outcome: AgentdWorkspaceActionResult }) {
  if (outcome.kind === "error") return <WorkspaceError error={outcome.error} />;
  if (outcome.kind === "workspace") return null;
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

function WorkspaceError({ error }: { readonly error: AgentdWorkspaceError }) {
  return (
    <p role="alert" className="whitespace-pre-wrap break-words text-destructive">
      {error.code === "agent_terminal" ? (
        <T>Workspaces can only be managed from a person’s session, not an agent’s.</T>
      ) : (
        error.message
      )}
    </p>
  );
}

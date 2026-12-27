import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AgentdWorkerTool } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import { agentdEnvironment, useAgentdCommands, useAgentdStatus } from "~/lib/agentdState";
import { Button } from "../ui/button";
import {
  agentdIndicatorState,
  connectFixFor,
  type WorkerReadiness,
} from "./agentdVisibility.logic";
import {
  type CloudWorkspaceMachine,
  useCloudWorkers,
  useCloudWorkspaceMachine,
} from "./cloudWorkers";
import { TASK_WORKERS } from "./startTask.logic";

export function useAgentdState(environmentId: EnvironmentId | null) {
  const status = useAgentdStatus(environmentId);
  const failureTag =
    status.failure !== null && typeof status.failure === "object" && "_tag" in status.failure
      ? String(status.failure._tag)
      : status.error !== null
        ? "unknown"
        : null;
  return {
    state: agentdIndicatorState(status.data, failureTag),
    status: status.data,
    refresh: status.refresh,
  };
}

/**
 * What a readiness says: its label, the reason, and the fix as a sentence or agentd's command. A
 * Cloud workspace (`cloud`) has no terminal of the person's: plain sentences, never a command.
 */
export function useWorkerReadinessText(readiness: WorkerReadiness, cloud = false) {
  const gt = useGT();
  const none = { reason: null, fix: null, command: null };
  if (readiness.kind === "setup-required" && readiness.missing === "git-identity")
    return {
      label: gt`Background workers: Optional`,
      ...none,
      reason: gt`Background workers in your cloud workspace need a Git name and email; chats don’t.`,
    };
  if (cloud && readiness.kind !== "unknown") {
    switch (readiness.kind) {
      case "ready":
        return {
          label: gt`Background workers: Ready`,
          ...none,
          ...(readiness.missingSkills.length === 0
            ? {}
            : {
                reason: gt`LibraOS Engine Skills are missing in your cloud workspace. Workers still start without them.`,
              }),
        };
      case "setup-failed":
        return {
          label: gt`Background workers: Setup failed`,
          ...none,
          reason: readiness.check
            ? gt`A LibraOS Engine check is failing in your cloud workspace: ${{ check: readiness.check.id }}.`
            : gt`LibraOS Engine in your cloud workspace did not answer.`,
          fix: gt`Refresh in a minute, or open the LibraOS Engine page to see its checks.`,
        };
      case "setup-required": {
        const label = gt`Background workers: Setup required`;
        switch (readiness.missing) {
          case "engine":
            return {
              label,
              ...none,
              reason: gt`LibraOS Engine in your cloud workspace is not set up yet.`,
            };
          case "sign-in":
            return {
              label,
              ...none,
              reason: gt`Workers in your cloud workspace have no model to run on yet.`,
              fix: gt`They can run on your LibraOS key, the one this workspace’s chats use.`,
            };
          case "repository":
            return {
              label,
              ...none,
              reason: gt`This project is not a Git repository.`,
              fix: gt`Workers commit their work on a branch, so they need a project in Git.`,
            };
        }
      }
    }
  }
  switch (readiness.kind) {
    case "unknown":
      return { label: gt`Background workers`, ...none };
    case "ready":
      return {
        label: gt`Background workers: Ready`,
        ...none,
        ...(readiness.missingSkills.length === 0
          ? {}
          : {
              reason: gt`LibraOS Engine Skills are missing: ${{ skills: readiness.missingSkills.join(", ") }}. Workers still start without them.`,
            }),
      };
    case "setup-failed":
      return {
        label: gt`Background workers: Setup failed`,
        reason: readiness.check
          ? gt`LibraOS Engine check ${{ check: readiness.check.id }} is failing: ${{ detail: readiness.check.detail ?? readiness.check.status }}`
          : gt`LibraOS Engine did not answer.`,
        fix: readiness.check?.fix
          ? null
          : gt`Open the LibraOS Engine page to see its checks and Repair.`,
        command: readiness.check?.fix ?? null,
      };
    case "setup-required": {
      const label = gt`Background workers: Setup required`;
      switch (readiness.missing) {
        case "engine":
          return readiness.engine === "not-installed"
            ? {
                label,
                reason: gt`LibraOS Engine is not installed.`,
                fix: gt`Open the LibraOS Engine page for how to install it.`,
                command: null,
              }
            : {
                label,
                reason: gt`LibraOS Engine is not set up.`,
                fix: gt`Choose Set up LibraOS Engine, or run this on the environment:`,
                command: "libraos-engine init",
              };
        case "sign-in": {
          const worker = readiness.worker ? TASK_WORKERS[readiness.worker] : null;
          if (worker === null)
            return {
              label,
              reason: gt`LibraOS Engine names no default worker.`,
              fix: gt`Choose one in a terminal on the environment:`,
              command: "libraos-engine config set dispatch.default_tool claude",
            };
          if (readiness.worker === "antigravity")
            return {
              label,
              reason: gt`Antigravity has no gateway: ${{ detail: readiness.check?.detail ?? readiness.check?.status ?? "" }}`,
              fix: gt`Choose a gateway for Antigravity in Settings → Workers, or run:`,
              command: readiness.check?.fix ?? null,
            };
          if (readiness.worker === "pi")
            return {
              label,
              reason: gt`Pi is not ready: ${{ detail: readiness.check?.detail ?? readiness.check?.status ?? "" }}`,
              fix: gt`Set up Pi on the environment:`,
              command: readiness.check?.fix ?? null,
            };
          return {
            label,
            reason: readiness.check?.detail
              ? gt`${{ worker }} is not signed in: ${{ detail: readiness.check.detail }}`
              : gt`${{ worker }} is not signed in.`,
            fix: readiness.check?.fix ? gt`Sign in on the environment:` : null,
            command: readiness.check?.fix ?? null,
          };
        }
        case "repository":
          return {
            label,
            reason: gt`This project is not a Git repository.`,
            fix: gt`Workers commit their work on a branch. Run this in the project folder, then make a first commit:`,
            command: "git init",
          };
      }
    }
  }
}

/** One press of Fix: `agentd connect <tool>` for a failing check, then agentd's checks read again. */
interface ConnectFixAttempt {
  readonly check: string;
  readonly tool: AgentdWorkerTool;
  /** When connect returned; null while it runs. */
  readonly settledAt: number | null;
  readonly error: string | null;
}

/**
 * Fix for a failing check that `agentd connect` writes right again, and what the last press did:
 * running until agentd's checks are read after connect, then fixed or still failing.
 */
function useConnectFix(environmentId: EnvironmentId, readiness: WorkerReadiness) {
  const allowed = useAtomValue(agentdEnvironment.connectAgent.permissionAtom(environmentId));
  const { connectAgent } = useAgentdCommands();
  const status = useAgentdStatus(environmentId);
  const [attempt, setAttempt] = useState<ConnectFixAttempt | null>(null);
  const failing = readiness.kind === "setup-failed" ? (readiness.check ?? null) : null;
  const tool = failing === null ? null : connectFixFor(failing.id);
  const offer = allowed && failing !== null && tool !== null ? { check: failing.id, tool } : null;

  const settledAt = attempt?.settledAt ?? null;
  const checked =
    settledAt !== null &&
    (status.dataUpdatedAt > settledAt || (status.error !== null && !status.isPending));
  const after = status.data?.checks.find((check) => check.id === attempt?.check);
  const outcome =
    attempt === null
      ? null
      : !checked
        ? "running"
        : after !== undefined && after.status !== "fail"
          ? "fixed"
          : "still-failing";

  async function run() {
    if (offer === null) return;
    setAttempt({ ...offer, settledAt: null, error: null });
    // connect's onSettled reads agentd's status again; a read newer than this is the re-check.
    const result = await connectAgent({
      environmentId,
      input: { agent: offer.tool, dryRun: false },
    });
    const failure = result._tag === "Failure" ? squashAtomCommandFailure(result) : null;
    setAttempt({
      ...offer,
      settledAt: Date.now(),
      error: failure === null ? null : failure instanceof Error ? failure.message : String(failure),
    });
  }

  return { offer, attempt, outcome, run };
}

/** The readiness's reason, its fix, and the one action that fixes it here, if there is one. */
export function WorkerReadinessNotice({
  environmentId,
  readiness,
  enginePage = true,
  onSetUp,
}: {
  readonly environmentId: EnvironmentId;
  readonly readiness: WorkerReadiness;
  /** Off where the LibraOS Engine page is linked already. */
  readonly enginePage?: boolean;
  /** Opens Set up LibraOS Engine; absent where this connection cannot, or the page offers it. */
  readonly onSetUp?: (() => void) | undefined;
}) {
  const gt = useGT();
  const cloud = useCloudWorkspaceMachine(environmentId);
  const text = useWorkerReadinessText(readiness, cloud !== null);
  const connectFix = useConnectFix(environmentId, readiness);
  const { attempt, outcome } = connectFix;
  const fixed =
    attempt !== null && outcome === "fixed" ? (
      <p role="status" className="wrap-anywhere text-success-foreground text-xs">
        {gt`Fixed: LibraOS Engine check ${{ check: attempt.check }} passes now.`}
      </p>
    ) : null;
  if (text.reason === null) return fixed;
  const engine =
    enginePage &&
    ((readiness.kind === "setup-required" && readiness.missing === "engine") ||
      readiness.kind === "setup-failed");
  const setUp =
    readiness.kind === "setup-required" &&
    readiness.missing === "engine" &&
    readiness.engine === "not-set-up" &&
    onSetUp;
  const skills = readiness.kind === "ready";
  const workers =
    cloud !== null && readiness.kind === "setup-required" && readiness.missing === "sign-in"
      ? cloud
      : null;
  const offer = connectFix.offer;
  const running = outcome === "running";
  const stillFailing =
    attempt !== null && outcome === "still-failing" && attempt.check === offer?.check
      ? attempt
      : null;
  const command =
    text.command === null ? null : (
      <code className="block whitespace-pre-wrap break-words rounded-md bg-muted px-2 py-1 text-foreground">
        {text.command}
      </code>
    );
  return (
    <>
      {fixed}
      <div
        role={skills ? "status" : "alert"}
        className={
          skills
            ? "min-w-0 space-y-1 text-warning-foreground text-xs"
            : "min-w-0 space-y-1 text-destructive-foreground text-xs"
        }
      >
        <p className="wrap-anywhere">{text.reason}</p>
        {stillFailing !== null ? (
          <p className="wrap-anywhere">
            {stillFailing.error === null
              ? gt`Fix ran, but LibraOS Engine check ${{ check: stillFailing.check }} still fails.`
              : gt`Fix did not finish: ${{ error: stillFailing.error }}`}
          </p>
        ) : null}
        {text.fix !== null ? (
          <p className="wrap-anywhere text-muted-foreground">{text.fix}</p>
        ) : null}
        {offer !== null ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" variant="outline" disabled={running} onClick={connectFix.run}>
              {running ? <T>Fixing…</T> : gt({ context: "verb, repairs a failing check" })`Fix`}
            </Button>
            <span className="text-muted-foreground">
              <T>
                Adds LibraOS Engine to <Var>{TASK_WORKERS[offer.tool]}</Var>’s settings.
              </T>
            </span>
          </div>
        ) : null}
        {command !== null && offer !== null ? (
          <details open={stillFailing !== null} className="text-muted-foreground">
            <summary className="cursor-pointer">
              <T>Fix by hand</T>
            </summary>
            <div className="mt-1">{command}</div>
          </details>
        ) : (
          command
        )}
        {workers !== null ? <CloudWorkersFix machine={workers} /> : null}
        {skills && cloud === null ? <SkillsFix environmentId={environmentId} /> : null}
        {setUp || engine ? (
          <div className="flex flex-wrap gap-2 pt-1">
            {setUp ? (
              <Button size="xs" variant="outline" onClick={onSetUp}>
                <T>Set up LibraOS Engine</T>
              </Button>
            ) : null}
            {engine ? (
              <Button size="xs" variant="outline" render={<Link to="/agentd" />}>
                <T>LibraOS Engine page</T>
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </>
  );
}

/** A Cloud workspace's workers set up in the app, on the workspace's LibraOS key (core#2083). */
function CloudWorkersFix({ machine }: { readonly machine: CloudWorkspaceMachine }) {
  const { allowed, setup, run } = useCloudWorkers(machine);
  if (!allowed)
    return (
      <p className="wrap-anywhere text-muted-foreground">
        <T>Set them up from the LibraOS Next app on the computer that connected this workspace.</T>
      </p>
    );
  const running = setup?.kind === "running";
  return (
    <>
      {setup?.kind === "failed" ? <p className="wrap-anywhere">{setup.message}</p> : null}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button size="xs" variant="outline" disabled={running} onClick={() => void run()}>
          {running ? <T>Setting up workers…</T> : <T>Set up workers with your LibraOS key</T>}
        </Button>
      </div>
    </>
  );
}

function SkillsFix({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const worker = useAgentdStatus(environmentId).data?.defaultWorker ?? null;
  if (worker === null) return null;
  return (
    <>
      <p className="text-muted-foreground">
        <T>To add them, run this on the environment:</T>
      </p>
      <code className="block whitespace-pre-wrap break-words rounded-md bg-muted px-2 py-1 text-foreground">
        libraos-engine connect {worker}
      </code>
    </>
  );
}

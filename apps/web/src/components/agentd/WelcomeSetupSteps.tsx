import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { CircleCheckIcon, CircleDashedIcon, CircleIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { useState, type ReactNode } from "react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useLibraosGateway } from "../../lib/libraosGatewayState";
import { hasDesktopNotifications } from "../../threadNotifications";
import { Button } from "../ui/button";
import { libraosConnection } from "./libraosAccount.logic";
import {
  EMPTY_SETUP_STEP_CHOICES,
  openSetupStep,
  resolveSetupSteps,
  SetupStepChoices,
  type SetupStepId,
  setupStepChoicesKey,
  skipSetupStep,
  unskipSetupStep,
} from "./setupSteps.logic";

/**
 * The Welcome page's checklist: what each step enables, a button that does it here, and Skip for
 * the optional ones. Skipped steps stay listed with Undo, and the page opens again from Settings.
 */
export function WelcomeSetupSteps({
  environmentId,
  agentReady,
  agentsId,
}: {
  readonly environmentId: EnvironmentId;
  readonly agentReady: boolean;
  /** The agents list above, which the agent step scrolls to. */
  readonly agentsId: string;
}) {
  const gt = useGT();
  const [choices, setChoices] = useLocalStorage(
    setupStepChoicesKey(environmentId),
    EMPTY_SETUP_STEP_CHOICES,
    SetupStepChoices,
  );
  const libraos = libraosConnection(useLibraosGateway(environmentId));
  const notificationMode = useClientSettings((settings) => settings.notificationMode);
  const [notificationError, setNotificationError] = useState<string | null>(null);
  const { steps, doneCount } = resolveSetupSteps(
    {
      agentReady,
      libraosConnected: libraos.kind === "connected" || libraos.kind === "rejected",
      notificationsOn: hasDesktopNotifications(notificationMode),
    },
    choices,
  );

  const turnOnNotifications = async () => {
    setNotificationError(null);
    if (typeof Notification === "undefined" || !window.isSecureContext) {
      setNotificationError(
        gt`Notifications need a supported browser over HTTPS, or the desktop app.`,
      );
      return;
    }
    const permission = await settlePromise(() => Notification.requestPermission());
    if (permission._tag === "Failure" || permission.value !== "granted") {
      setNotificationError(
        gt`Allow notifications in your browser or system settings, then try again.`,
      );
      return;
    }
    await updateClientSettings({ notificationMode: "notifications" });
  };

  const copy: Record<SetupStepId, { title: string; description: string; action: ReactNode }> = {
    agent: {
      title: gt`Connect an agent`,
      description: gt`Needed to start threads. Install or sign in to one of the agents above.`,
      action: (
        <Button
          size="xs"
          variant="outline"
          onClick={() => document.getElementById(agentsId)?.focus()}
        >
          <T context="verb, moves to the agents list">Show agents</T>
        </Button>
      ),
    },
    libraos: {
      title: gt`Sign in to LibraOS`,
      description: gt`Optional. Cloud workers, your other computers and phone, and models with no agent to install.`,
      action: (
        <Button
          size="xs"
          variant="outline"
          render={<Link to="." search={{ screen: "gateway" }} hash={true} />}
        >
          <T context="verb, opens LibraOS sign-in">Sign in</T>
        </Button>
      ),
    },
    connectors: {
      title: gt`Connect tools`,
      description: gt`Optional. MCP servers give your agents access to services such as GitHub or your docs.`,
      action: (
        <Button
          size="xs"
          variant="outline"
          onClick={() => setChoices((current) => openSetupStep(current, "connectors"))}
          render={<Link to="/plugins" search={{ pane: "connectors" }} />}
        >
          <T context="verb, opens a page">Open</T>
        </Button>
      ),
    },
    skills: {
      title: gt`Choose skills`,
      description: gt`Optional. Skills teach agents repeatable tasks; review which ones each agent uses.`,
      action: (
        <Button
          size="xs"
          variant="outline"
          onClick={() => setChoices((current) => openSetupStep(current, "skills"))}
          render={<Link to="/plugins" search={{ pane: "skills" }} />}
        >
          <T context="verb, opens a page">Open</T>
        </Button>
      ),
    },
    notifications: {
      title: gt`Allow notifications`,
      description:
        notificationError ??
        gt`Optional. Your system tells you when a thread finishes or needs your approval.`,
      action: (
        <Button size="xs" variant="outline" onClick={() => void turnOnNotifications()}>
          <T context="verb, grants notification permission">Allow</T>
        </Button>
      ),
    },
  };

  return (
    <section aria-label={gt`Setup steps`} className="mt-6 rounded-lg border bg-card px-4 py-3">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-medium">
          <T>Setup steps</T>
        </h2>
        <p className="text-xs text-muted-foreground">
          {gt`${{ done: doneCount }} of ${{ total: steps.length }} done`}
        </p>
      </div>
      <ul className="space-y-2.5">
        {steps.map((step) => {
          const { title, description, action } = copy[step.id];
          return (
            <li
              key={step.id}
              aria-label={title}
              data-status={step.status}
              className="flex items-start gap-3"
            >
              <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center">
                {step.status === "done" ? (
                  <CircleCheckIcon className="size-4 text-success" aria-hidden="true" />
                ) : step.status === "skipped" ? (
                  <CircleDashedIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                ) : (
                  <CircleIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{title}</p>
                <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
              </div>
              <span className="flex shrink-0 items-center gap-1.5">
                {step.status === "done" ? (
                  <span role="status" className="text-xs text-success-foreground">
                    <T context="setup step status">Done</T>
                  </span>
                ) : step.status === "skipped" ? (
                  <>
                    <span className="text-xs text-muted-foreground">
                      <T context="setup step status">Skipped</T>
                    </span>
                    <Button
                      size="xs"
                      variant="ghost"
                      aria-label={gt`Undo skip: ${{ step: title }}`}
                      onClick={() => setChoices((current) => unskipSetupStep(current, step.id))}
                    >
                      <T context="verb, brings a skipped setup step back">Undo</T>
                    </Button>
                  </>
                ) : (
                  <>
                    {action}
                    {step.required ? null : (
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label={gt`Skip: ${{ step: title }}`}
                        onClick={() => setChoices((current) => skipSetupStep(current, step.id))}
                      >
                        <T context="verb, skips an optional setup step">Skip</T>
                      </Button>
                    )}
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">
        <T>
          Only an agent is needed. Come back to these steps any time from Settings → About → Welcome
          page.
        </T>
      </p>
    </section>
  );
}

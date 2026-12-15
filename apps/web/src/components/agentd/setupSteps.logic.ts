import type { EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const SETUP_STEP_IDS = ["agent", "libraos", "connectors", "skills", "notifications"] as const;
export type SetupStepId = (typeof SETUP_STEP_IDS)[number];

/** Only an agent is needed to use the app; every other step adds something on top. */
const REQUIRED_STEPS: ReadonlySet<SetupStepId> = new Set(["agent"]);

export type SetupStepStatus = "done" | "skipped" | "todo";

/** What the user did with the checklist on one computer: kept so Skip and opened steps last. */
export const SetupStepChoices = Schema.Struct({
  skipped: Schema.Array(Schema.Literals(SETUP_STEP_IDS)),
  // Connectors and skills have no single "configured" state; opening them from here counts.
  opened: Schema.Array(Schema.Literals(SETUP_STEP_IDS)),
});
export type SetupStepChoices = typeof SetupStepChoices.Type;

export const EMPTY_SETUP_STEP_CHOICES: SetupStepChoices = { skipped: [], opened: [] };

export const setupStepChoicesKey = (environmentId: EnvironmentId) =>
  `t3code:welcome-setup-steps:${environmentId}`;

export interface SetupStepFacts {
  readonly agentReady: boolean;
  readonly libraosConnected: boolean;
  readonly notificationsOn: boolean;
}

export interface SetupStep {
  readonly id: SetupStepId;
  readonly required: boolean;
  readonly status: SetupStepStatus;
}

/**
 * The Welcome page's setup steps in order. A step that is done stays done even if it was skipped
 * earlier; a required step can never be skipped.
 */
export function resolveSetupSteps(facts: SetupStepFacts, choices: SetupStepChoices) {
  const doneByFact: Record<SetupStepId, boolean> = {
    agent: facts.agentReady,
    libraos: facts.libraosConnected,
    connectors: choices.opened.includes("connectors"),
    skills: choices.opened.includes("skills"),
    notifications: facts.notificationsOn,
  };
  const steps: SetupStep[] = SETUP_STEP_IDS.map((id) => {
    const required = REQUIRED_STEPS.has(id);
    const status: SetupStepStatus = doneByFact[id]
      ? "done"
      : !required && choices.skipped.includes(id)
        ? "skipped"
        : "todo";
    return { id, required, status };
  });
  return {
    steps,
    doneCount: steps.filter((step) => step.status === "done").length,
    remainingCount: steps.filter((step) => step.status === "todo").length,
  };
}

export function skipSetupStep(choices: SetupStepChoices, id: SetupStepId): SetupStepChoices {
  if (REQUIRED_STEPS.has(id) || choices.skipped.includes(id)) return choices;
  return { ...choices, skipped: [...choices.skipped, id] };
}

export function unskipSetupStep(choices: SetupStepChoices, id: SetupStepId): SetupStepChoices {
  return choices.skipped.includes(id)
    ? { ...choices, skipped: choices.skipped.filter((skipped) => skipped !== id) }
    : choices;
}

export function openSetupStep(choices: SetupStepChoices, id: SetupStepId): SetupStepChoices {
  return choices.opened.includes(id) ? choices : { ...choices, opened: [...choices.opened, id] };
}

import type { AgentdConnector, AgentdConnectorScope } from "@t3tools/contracts/agentdCustomize";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider, ServerProviderSkill } from "@t3tools/contracts/server";
import * as Schema from "effect/Schema";

import type { LibraosConnection } from "./libraosAccount.logic";

const SETUP_STEP_IDS = [
  "agent",
  "defaultAgent",
  "libraos",
  "connectors",
  "skills",
  "notifications",
] as const;
export type SetupStepId = (typeof SETUP_STEP_IDS)[number];

/** Only an agent is needed to use the app; every other step adds something on top. */
const REQUIRED_STEPS: ReadonlySet<SetupStepId> = new Set(["agent"]);
/**
 * Steps whose state the app cannot fully read: the agents' own connectors and skills live outside
 * its settings, so the user can say they are done.
 */
const CONFIRMABLE_STEPS: ReadonlySet<SetupStepId> = new Set(["connectors", "skills"]);

export type SetupStepStatus = "done" | "skipped" | "todo";

/** What the user did with the checklist on one computer: kept so Skip and Mark done last. */
export const SetupStepChoices = Schema.Struct({
  skipped: Schema.Array(Schema.Literals(SETUP_STEP_IDS)),
  confirmed: Schema.Array(Schema.Literals(SETUP_STEP_IDS)),
});
export type SetupStepChoices = typeof SetupStepChoices.Type;

export const EMPTY_SETUP_STEP_CHOICES: SetupStepChoices = { skipped: [], confirmed: [] };

export const setupStepChoicesKey = (environmentId: EnvironmentId) =>
  `t3code:welcome-setup-steps:${environmentId}`;

export type NotificationPermissionState = NotificationPermission | "unsupported";

export interface SetupStepFacts {
  readonly agentReady: boolean;
  /** A default model for new threads is saved, rather than picked automatically. */
  readonly defaultAgentChosen: boolean;
  /** A switched-on MCP server, for every agent or in an agent's own configuration. */
  readonly connectorsConfigured: boolean;
  /** An agent reports a skill someone added, not only the ones it ships with. */
  readonly skillsInstalled: boolean;
  readonly libraos: LibraosConnection["kind"];
  readonly notificationsWanted: boolean;
  readonly notificationPermission: NotificationPermissionState;
}

export interface SetupStep {
  readonly id: SetupStepId;
  readonly required: boolean;
  /** Done because the user said so, which they can take back. */
  readonly confirmable: boolean;
  readonly status: SetupStepStatus;
}

/**
 * The Welcome page's setup steps in order. A step that is done stays done even if it was skipped
 * earlier; a required step can never be skipped. A Gateway that refused the key, or notifications
 * the system no longer allows, are not done: their step keeps its action to fix them.
 */
export function resolveSetupSteps(facts: SetupStepFacts, choices: SetupStepChoices) {
  const doneByFact: Record<SetupStepId, boolean> = {
    agent: facts.agentReady,
    defaultAgent: facts.defaultAgentChosen,
    libraos: facts.libraos === "connected",
    connectors: facts.connectorsConfigured,
    skills: facts.skillsInstalled,
    notifications: facts.notificationsWanted && facts.notificationPermission === "granted",
  };
  const steps: SetupStep[] = SETUP_STEP_IDS.map((id) => {
    const required = REQUIRED_STEPS.has(id);
    // Undo is offered only where the user's word is what made the step done.
    const confirmable = CONFIRMABLE_STEPS.has(id) && !doneByFact[id];
    const status: SetupStepStatus =
      doneByFact[id] || (confirmable && choices.confirmed.includes(id))
        ? "done"
        : !required && choices.skipped.includes(id)
          ? "skipped"
          : "todo";
    return { id, required, confirmable, status };
  });
  return {
    steps,
    doneCount: steps.filter((step) => step.status === "done").length,
    remainingCount: steps.filter((step) => step.status === "todo").length,
  };
}

/** Codex lists the skills it ships (system) and an administrator's (admin); neither was chosen here. */
const BUILT_IN_SKILL_SCOPES: ReadonlySet<string> = new Set(["system", "admin"]);
/** OpenCode 2 lists the skills it ships (opencode, report) with no scope, under this path. */
const OPENCODE_BUILT_IN_SKILL_PATH = "/builtin/";

const isBuiltInSkill = (skill: Pick<ServerProviderSkill, "scope" | "path">) =>
  skill.scope === undefined
    ? skill.path.startsWith(OPENCODE_BUILT_IN_SKILL_PATH)
    : BUILT_IN_SKILL_SCOPES.has(skill.scope);

export function hasAddedSkill(
  providers: ReadonlyArray<
    Pick<ServerProvider, "enabled"> & {
      readonly skills: ReadonlyArray<Pick<ServerProviderSkill, "enabled" | "scope" | "path">>;
    }
  >,
) {
  return providers.some(
    (provider) =>
      provider.enabled && provider.skills.some((skill) => skill.enabled && !isBuiltInSkill(skill)),
  );
}

/** A gateway's servers come with signing in to it, and managed ones from an administrator. */
const GIVEN_CONNECTOR_SCOPES: ReadonlySet<AgentdConnectorScope> = new Set(["gateway", "managed"]);

/** An agent's own configuration has a switched-on connector someone added, as Connectors lists it. */
export function hasAddedConnector(
  connectors: {
    readonly agents: ReadonlyArray<{
      readonly connectors: ReadonlyArray<Pick<AgentdConnector, "enabled" | "scope" | "problem">>;
    }>;
  } | null,
) {
  return (
    connectors?.agents.some((agent) =>
      agent.connectors.some(
        (connector) =>
          connector.enabled &&
          connector.problem === undefined &&
          !GIVEN_CONNECTOR_SCOPES.has(connector.scope),
      ),
    ) ?? false
  );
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

export function confirmSetupStep(choices: SetupStepChoices, id: SetupStepId): SetupStepChoices {
  if (!CONFIRMABLE_STEPS.has(id) || choices.confirmed.includes(id)) return choices;
  return { ...choices, confirmed: [...choices.confirmed, id] };
}

export function unconfirmSetupStep(choices: SetupStepChoices, id: SetupStepId): SetupStepChoices {
  return choices.confirmed.includes(id)
    ? { ...choices, confirmed: choices.confirmed.filter((confirmed) => confirmed !== id) }
    : choices;
}

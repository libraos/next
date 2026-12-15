import { describe, expect, it } from "vite-plus/test";

import {
  EMPTY_SETUP_STEP_CHOICES,
  openSetupStep,
  resolveSetupSteps,
  skipSetupStep,
  unskipSetupStep,
} from "./setupSteps.logic";

const nothing = { agentReady: false, libraosConnected: false, notificationsOn: false };
const statuses = (result: ReturnType<typeof resolveSetupSteps>) =>
  Object.fromEntries(result.steps.map((step) => [step.id, step.status]));

describe("resolveSetupSteps", () => {
  it("marks only the agent required and counts done and remaining steps", () => {
    const result = resolveSetupSteps(
      { ...nothing, agentReady: true, notificationsOn: true },
      EMPTY_SETUP_STEP_CHOICES,
    );
    expect(result.steps.filter((step) => step.required).map((step) => step.id)).toEqual(["agent"]);
    expect(statuses(result)).toEqual({
      agent: "done",
      libraos: "todo",
      connectors: "todo",
      skills: "todo",
      notifications: "done",
    });
    expect(result.doneCount).toBe(2);
    expect(result.remainingCount).toBe(3);
  });

  it("skips optional steps, never the agent, and Undo brings them back", () => {
    let choices = skipSetupStep(EMPTY_SETUP_STEP_CHOICES, "libraos");
    choices = skipSetupStep(choices, "agent");
    choices = skipSetupStep(choices, "libraos");
    expect(choices.skipped).toEqual(["libraos"]);
    expect(statuses(resolveSetupSteps(nothing, choices))).toMatchObject({
      agent: "todo",
      libraos: "skipped",
    });
    expect(resolveSetupSteps(nothing, choices).remainingCount).toBe(4);

    choices = unskipSetupStep(choices, "libraos");
    expect(statuses(resolveSetupSteps(nothing, choices)).libraos).toBe("todo");
  });

  it("shows a skipped step as done once it is done another way", () => {
    const choices = skipSetupStep(EMPTY_SETUP_STEP_CHOICES, "libraos");
    expect(
      statuses(resolveSetupSteps({ ...nothing, libraosConnected: true }, choices)).libraos,
    ).toBe("done");
  });

  it("counts connectors and skills as done once opened from the checklist", () => {
    const choices = openSetupStep(openSetupStep(EMPTY_SETUP_STEP_CHOICES, "skills"), "skills");
    expect(choices.opened).toEqual(["skills"]);
    expect(statuses(resolveSetupSteps(nothing, choices))).toMatchObject({
      connectors: "todo",
      skills: "done",
    });
  });
});

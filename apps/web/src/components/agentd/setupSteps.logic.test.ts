import { describe, expect, it } from "vite-plus/test";

import {
  confirmSetupStep,
  EMPTY_SETUP_STEP_CHOICES,
  resolveSetupSteps,
  type SetupStepFacts,
  skipSetupStep,
  unconfirmSetupStep,
  unskipSetupStep,
} from "./setupSteps.logic";

const nothing: SetupStepFacts = {
  agentReady: false,
  libraos: "signedOut",
  notificationsWanted: false,
  notificationPermission: "default",
};
const statuses = (result: ReturnType<typeof resolveSetupSteps>) =>
  Object.fromEntries(result.steps.map((step) => [step.id, step.status]));

describe("resolveSetupSteps", () => {
  it("marks only the agent required and counts done and remaining steps", () => {
    const result = resolveSetupSteps(
      {
        ...nothing,
        agentReady: true,
        notificationsWanted: true,
        notificationPermission: "granted",
      },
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
    expect(statuses(resolveSetupSteps({ ...nothing, libraos: "connected" }, choices)).libraos).toBe(
      "done",
    );
  });

  it("leaves LibraOS to do while the Gateway rejects the key or the read failed", () => {
    for (const libraos of ["rejected", "failed", "checking"] as const) {
      expect(
        statuses(resolveSetupSteps({ ...nothing, libraos }, EMPTY_SETUP_STEP_CHOICES)),
      ).toMatchObject({ libraos: "todo" });
    }
  });

  it("counts notifications only while the system allows them as well as the setting", () => {
    const wanted = { ...nothing, notificationsWanted: true };
    for (const notificationPermission of ["denied", "default", "unsupported"] as const) {
      expect(
        statuses(resolveSetupSteps({ ...wanted, notificationPermission }, EMPTY_SETUP_STEP_CHOICES))
          .notifications,
      ).toBe("todo");
    }
    expect(
      statuses(
        resolveSetupSteps(
          { ...nothing, notificationPermission: "granted" },
          EMPTY_SETUP_STEP_CHOICES,
        ),
      ).notifications,
    ).toBe("todo");
  });

  it("completes connectors and skills only when the user marks them done, and can take it back", () => {
    expect(statuses(resolveSetupSteps(nothing, EMPTY_SETUP_STEP_CHOICES))).toMatchObject({
      connectors: "todo",
      skills: "todo",
    });
    let choices = confirmSetupStep(confirmSetupStep(EMPTY_SETUP_STEP_CHOICES, "skills"), "skills");
    // Steps the app can read itself cannot be marked done by hand.
    choices = confirmSetupStep(choices, "libraos");
    expect(choices.confirmed).toEqual(["skills"]);
    expect(statuses(resolveSetupSteps(nothing, choices))).toMatchObject({
      connectors: "todo",
      skills: "done",
      libraos: "todo",
    });
    choices = unconfirmSetupStep(choices, "skills");
    expect(statuses(resolveSetupSteps(nothing, choices)).skills).toBe("todo");
  });
});

import type { AgentdConnectorScope } from "@t3tools/contracts/agentdCustomize";
import { describe, expect, it } from "vite-plus/test";

import {
  confirmSetupStep,
  EMPTY_SETUP_STEP_CHOICES,
  hasAddedConnector,
  hasAddedSkill,
  resolveSetupSteps,
  type SetupStepFacts,
  skipSetupStep,
  unconfirmSetupStep,
  unskipSetupStep,
} from "./setupSteps.logic";

const nothing: SetupStepFacts = {
  agentReady: false,
  defaultAgentChosen: false,
  connectorsConfigured: false,
  skillsInstalled: false,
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
      defaultAgent: "todo",
      libraos: "todo",
      connectors: "todo",
      skills: "todo",
      notifications: "done",
    });
    expect(result.doneCount).toBe(2);
    expect(result.remainingCount).toBe(4);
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
    expect(resolveSetupSteps(nothing, choices).remainingCount).toBe(5);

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

  it("counts a default agent only once a default model is saved", () => {
    expect(statuses(resolveSetupSteps(nothing, EMPTY_SETUP_STEP_CHOICES)).defaultAgent).toBe(
      "todo",
    );
    const chosen = resolveSetupSteps(
      { ...nothing, defaultAgentChosen: true },
      EMPTY_SETUP_STEP_CHOICES,
    );
    expect(statuses(chosen).defaultAgent).toBe("done");
    expect(chosen.steps.find((step) => step.id === "defaultAgent")?.required).toBe(false);
    // Not something to tick by hand: the setting is the answer.
    expect(confirmSetupStep(EMPTY_SETUP_STEP_CHOICES, "defaultAgent").confirmed).toEqual([]);
  });

  it("counts connectors done from a configured MCP server, with no Undo to offer", () => {
    const step = resolveSetupSteps(
      { ...nothing, connectorsConfigured: true },
      EMPTY_SETUP_STEP_CHOICES,
    ).steps.find((candidate) => candidate.id === "connectors");
    expect(step).toMatchObject({ status: "done", confirmable: false });
  });

  it("counts a connector in an agent's own settings, not a gateway's, a managed or a broken one", () => {
    const connector = (scope: AgentdConnectorScope, enabled = true, problem?: string) =>
      problem === undefined ? { scope, enabled } : { scope, enabled, problem };
    const of = (...connectors: ReturnType<typeof connector>[]) => ({ agents: [{ connectors }] });
    expect(hasAddedConnector(null)).toBe(false);
    expect(hasAddedConnector({ agents: [] })).toBe(false);
    expect(hasAddedConnector(of(connector("gateway"), connector("managed")))).toBe(false);
    expect(hasAddedConnector(of(connector("user", false)))).toBe(false);
    expect(hasAddedConnector(of(connector("user", true, "cannot read")))).toBe(false);
    expect(hasAddedConnector(of(connector("user")))).toBe(true);
    expect(hasAddedConnector(of(connector("project")))).toBe(true);
    expect(hasAddedConnector(of(connector("plugin")))).toBe(true);
  });

  it("counts skills done once an agent has one someone added, not only the ones it ships", () => {
    const skill = (scope: string | undefined, enabled = true, path = "/skills/a/SKILL.md") =>
      scope === undefined ? { enabled, path } : { enabled, scope, path };
    expect(hasAddedSkill([])).toBe(false);
    expect(hasAddedSkill([{ enabled: true, skills: [skill("system"), skill("admin")] }])).toBe(
      false,
    );
    expect(hasAddedSkill([{ enabled: true, skills: [skill("user", false)] }])).toBe(false);
    expect(hasAddedSkill([{ enabled: false, skills: [skill("user")] }])).toBe(false);
    expect(hasAddedSkill([{ enabled: true, skills: [skill("repo")] }])).toBe(true);
    expect(hasAddedSkill([{ enabled: true, skills: [skill(undefined)] }])).toBe(true);
    // OpenCode 2 ships these with no scope; only the path says they are its own.
    const openCodeShipped = [
      skill(undefined, true, "/builtin/opencode.md"),
      skill(undefined, true, "/builtin/report.md"),
    ];
    expect(hasAddedSkill([{ enabled: true, skills: openCodeShipped }])).toBe(false);
    expect(
      hasAddedSkill([
        {
          enabled: true,
          skills: [
            ...openCodeShipped,
            skill(undefined, true, "/work/.opencode/skills/plum/SKILL.md"),
          ],
        },
      ]),
    ).toBe(true);

    const step = resolveSetupSteps(
      { ...nothing, skillsInstalled: true },
      EMPTY_SETUP_STEP_CHOICES,
    ).steps.find((candidate) => candidate.id === "skills");
    expect(step).toMatchObject({ status: "done", confirmable: false });
  });
});

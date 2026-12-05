import { assert, describe, it } from "@effect/vitest";

import {
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH,
  T3_CODE_ORCHESTRATION_INSTRUCTIONS,
  runTasksOnInstructions,
  t3AcpPromptWithInstructions,
  t3OrchestrationPrompt,
  t3OrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";

describe("T3 device instructions", () => {
  it("route device work through device_open and give Claude the line that loads the tools", () => {
    for (const intent of [
      "`device_list`",
      "`device_open`",
      "`agent-device`",
      "ssh",
      "`hostId`",
      "`deviceId`",
    ]) {
      assert.include(T3_CODE_DEVICE_TOOL_INSTRUCTIONS, intent);
    }
    // device_open rejects `id`, which is only device_list's field for the device.
    assert.notInclude(T3_CODE_DEVICE_TOOL_INSTRUCTIONS, "`id`");
    assert.notInclude(T3_CODE_DEVICE_TOOL_INSTRUCTIONS, "ToolSearch");
    const loadLine =
      " Load them with ToolSearch `select:mcp__agentd-next__device_list,mcp__agentd-next__device_open,mcp__agentd-next__device_screenshot,mcp__agentd-next__device_close`.";
    assert.include(T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH, loadLine);
    assert.equal(
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH.replace(loadLine, ""),
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
    );
  });

  it("open the app before the returned command's snapshots, screenshots and input", () => {
    assert.include(
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
      "its snapshots, screenshots and input need `open <app>` first,",
    );
  });

  it("keep the failure rule from taking over or closing a session another thread holds", () => {
    // agent-device's DEVICE_IN_USE advice is to rerun with the owner's --session or close it first.
    assert.include(
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
      "follow its advice once, but never reuse or close another session unless the user explicitly asked; if it still fails,",
    );
  });

  it("reach OpenCode and Cursor only when the session holds device access", () => {
    assert.include(t3OrchestrationSystemPrompt(true, true), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(t3OrchestrationSystemPrompt(true, false), "## LibraOS Next devices");
    assert.isUndefined(t3OrchestrationSystemPrompt(false, true));

    const firstRun = (hasDeviceTools: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools,
        orchestrationDelivered: false,
        deviceInstructionsDelivered: false,
      });
    assert.include(firstRun(true), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(firstRun(false), "## LibraOS Next devices");

    const laterRun = (deviceInstructionsDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools: true,
        orchestrationDelivered: true,
        deviceInstructionsDelivered,
      });
    assert.include(laterRun(false), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(laterRun(false), T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(laterRun(true), "Check the login screen.");

    // A provider's own guidance reaches a conversation that already had the rest.
    const providerRun = (providerInstructionsDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = { interactionMode: "default", hasT3Mcp: true, hasDeviceTools: false } as const;
    const withDevices = t3AcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    assert.include(withDevices, T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      t3AcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(
      t3AcpPromptWithInstructions({ prompt: "Hi.", state }),
      "## LibraOS Next devices",
    );
    const withProxy = t3AcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "`thread_launch`");
    assert.include(withProxy, "LibraOS Engine workers");
    assert.include(withProxy, "LibraOS Engine schedules");
    assert.notMatch(withProxy, /\b(delegate_task|task_status|task_cancel|schedule_task)\b/);
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(t3AcpPromptWithInstructions({ prompt: "Hi.", state }), "tool_call(");
  });
});

describe("Run tasks on instructions", () => {
  const cloud = runTasksOnInstructions({
    mode: "cloud",
    cwd: "/home/me/repo",
    budget: "60m,$5",
    worker: "claude",
  });

  it("hand code changes to an automatic worker with the default budget, never unpublished", () => {
    for (const part of [
      "`handoff_offer`",
      "where=auto",
      "to=any",
      "cwd=`/home/me/repo`",
      "worker=claude",
      "budget=60m,$5",
      "no_check",
      "Never set publish=none",
      "tiny edits included",
      "Don't ask for confirmation",
      "handoff_wait",
      "Ordinary coding tasks need no AgentD tools",
    ]) {
      assert.include(cloud, part);
    }
    assert.notMatch(cloud, /(?<!Never set )publish=none/);
  });

  it("reply in the user's language with one plain line, no task id, codes or unasked git advice", () => {
    for (const part of [
      "in the language of the user's message",
      "in one line in plain words where it runs and its cap",
      "Never show the task id (hof-…), field names or route codes",
      "no git, commit or push advice the user didn't ask for",
    ]) {
      assert.include(cloud, part);
    }
    assert.notInclude(runTasksOnInstructions({ mode: "local-again" }), "hof-");
  });

  it("keep questions, this machine's work and an explicit here local", () => {
    for (const part of ["questions", "planning", "local secrets", "says to do here"]) {
      assert.include(cloud, part);
    }
  });

  it("stay within Codex's entry limit and leave the worker out when Engine named none", () => {
    assert.isBelow(new TextEncoder().encode(cloud).byteLength, 4_000);
    const noWorker = runTasksOnInstructions({
      mode: "cloud",
      cwd: "/r",
      budget: "30m,$2",
      worker: null,
    });
    assert.notInclude(noWorker, "worker=");
    assert.include(noWorker, "budget=30m,$2");
  });

  it("keep a folder name from adding lines or closing the path", () => {
    const text = runTasksOnInstructions({
      mode: "cloud",
      cwd: "/r/a\nb`c",
      budget: "60m,$5",
      worker: null,
    });
    assert.include(text, "cwd=`/r/a?b'c`");
  });

  it("say once that This machine applies again", () => {
    const text = runTasksOnInstructions({ mode: "local-again" });
    assert.include(text, "This machine");
    assert.notInclude(text, "handoff_offer");
  });
});

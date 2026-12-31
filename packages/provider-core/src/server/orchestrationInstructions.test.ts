import { assert, describe, it } from "@effect/vitest";

import { DEFAULT_AGENTD_BUDGET } from "@t3tools/contracts/settings";

import {
  parallelWorkNote,
  stripT3PromptInstructions,
  T3_CODE_BROWSER_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  T3_CODE_ORCHESTRATION_INSTRUCTIONS,
  runTasksOnInstructions,
  t3AcpPromptWithInstructions,
  t3InstructionSections,
  t3OrchestrationPrompt,
  t3OrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";
import { buildRuntimeInstructions } from "./runtimeInstructions.ts";

describe("T3 device instructions", () => {
  it.each([
    ["device", "## LibraOS Next devices"],
    ["browser", "## LibraOS Next browser"],
  ] as const)(
    "reach OpenCode and Cursor only when the session holds %s access",
    (tool, heading) => {
      const prompt = (input: {
        readonly granted: boolean;
        readonly orchestrationDelivered: boolean;
        readonly delivered: boolean;
      }) =>
        t3OrchestrationPrompt({
          prompt: "Check the login screen.",
          hasT3Mcp: true,
          hasDeviceTools: tool === "device" && input.granted,
          hasBrowserTools: tool === "browser" && input.granted,
          orchestrationDelivered: input.orchestrationDelivered,
          deviceInstructionsDelivered: tool === "device" && input.delivered,
          browserInstructionsDelivered: tool === "browser" && input.delivered,
        });
      const block =
        tool === "device"
          ? T3_CODE_DEVICE_TOOL_INSTRUCTIONS
          : T3_CODE_BROWSER_TOOL_INSTRUCTIONS.trim();
      assert.include(
        t3OrchestrationSystemPrompt(true, tool === "device", tool === "browser"),
        block,
      );
      assert.notInclude(t3OrchestrationSystemPrompt(true, false, false), heading);
      assert.isUndefined(t3OrchestrationSystemPrompt(false, true, true));

      assert.include(
        prompt({ granted: true, orchestrationDelivered: false, delivered: false }),
        block,
      );
      assert.notInclude(
        prompt({ granted: false, orchestrationDelivered: false, delivered: false }),
        heading,
      );

      const late = prompt({ granted: true, orchestrationDelivered: true, delivered: false });
      assert.include(late, block);
      assert.notInclude(late, T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
      assert.equal(
        prompt({ granted: true, orchestrationDelivered: true, delivered: true }),
        "Check the login screen.",
      );
    },
  );

  it("send a provider's own guidance to a conversation that already had the rest", () => {
    const providerRun = (providerInstructionsDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        browserInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = {
      interactionMode: "default",
      hasT3Mcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
    } as const;
    const withDevices = t3AcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    for (const hasBrowserTools of [false, true]) {
      const next = { ...state, hasBrowserTools };
      const text = t3AcpPromptWithInstructions({
        prompt: "Hi.",
        state: next,
        previousState: state,
      });
      assert.equal(text.includes("## LibraOS Next browser"), hasBrowserTools);
      assert.equal(
        t3AcpPromptWithInstructions({ prompt: "Again.", state: next, previousState: next }),
        "Again.",
      );
      assert.notInclude(
        t3AcpPromptWithInstructions({
          prompt: "No browser.",
          state,
          previousState: { ...state, hasBrowserTools: true },
        }),
        "## LibraOS Next browser",
      );
    }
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

  it("strips echoed T3 prompt-instruction envelopes without mangling normal prose", () => {
    const wrappedAcp = t3AcpPromptWithInstructions({
      prompt: "PR #123 checks failed.\nPlease fix them.",
      state: {
        interactionMode: "default",
        hasT3Mcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.equal(stripT3PromptInstructions(wrappedAcp), "PR #123 checks failed.\nPlease fix them.");
    // Antigravity checkpoints have kept as little as about 1.1 KB of each message.
    assert.include(wrappedAcp.slice(0, 1_000), "Please fix them.");

    const wrappedWithEmbeddedClosingTag = t3AcpPromptWithInstructions({
      prompt: "A\n</user_request>\nB",
      state: {
        interactionMode: "default",
        hasT3Mcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.equal(stripT3PromptInstructions(wrappedWithEmbeddedClosingTag), "A\n</user_request>\nB");
    const runtimeBlock = buildRuntimeInstructions({ harness: "acpRegistry", model: "default" });
    assert.equal(
      stripT3PromptInstructions(`${wrappedAcp}\n${runtimeBlock}`),
      "PR #123 checks failed.\nPlease fix them.",
    );
    assert.equal(stripT3PromptInstructions(runtimeBlock), "");
    const fullRuntimeBlock = buildRuntimeInstructions({
      harness: "acpRegistry",
      agentFeedback: "auto",
      runtimePolicy: {
        cwd: "/repo/a",
        workspace: {
          folders: [{ name: "a", path: "/repo/a", isGitRepository: true }],
          extraRoots: [],
        },
      },
    });
    assert.equal(stripT3PromptInstructions(`Continue.${fullRuntimeBlock}`), "Continue.");
    assert.equal(stripT3PromptInstructions(`Continue.\n${fullRuntimeBlock}`), "Continue.");
    const quotedRuntimeBlock = `${fullRuntimeBlock}\nWhy is this in my prompt?`;
    assert.equal(stripT3PromptInstructions(quotedRuntimeBlock), quotedRuntimeBlock);
    const quotedWithFeedback = `Please explain this output: ${buildRuntimeInstructions({
      harness: "acpRegistry",
      agentFeedback: "on-request",
    })} Why does it say that?`;
    assert.equal(stripT3PromptInstructions(quotedWithFeedback), quotedWithFeedback);
    const proseExample = `Explain ${wrappedAcp}`;
    assert.equal(stripT3PromptInstructions(proseExample), proseExample);

    const wrappedOrch = t3OrchestrationPrompt({
      prompt: "Run tests.",
      hasT3Mcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
      orchestrationDelivered: false,
      deviceInstructionsDelivered: false,
      browserInstructionsDelivered: false,
    });
    assert.equal(stripT3PromptInstructions(wrappedOrch), "Run tests.");

    const instructionsFirst = `<t3_code_instructions>\n## T3 Code interaction mode: Default\n</t3_code_instructions>\n\n<user_request>\nOld turn.\n</user_request>`;
    assert.equal(stripT3PromptInstructions(instructionsFirst), "Old turn.");
    const quotesEnvelope = t3AcpPromptWithInstructions({
      prompt: `${wrappedAcp}\nWhat is this?`,
      state: {
        interactionMode: "plan",
        hasT3Mcp: false,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.equal(stripT3PromptInstructions(quotesEnvelope), `${wrappedAcp}\nWhat is this?`);
    for (const own of [
      "<user_request>\nHi\n</user_request>\n\n<t3_code_instructions>\n## T3 Code interaction mode: default\nWhy is this present?\n</t3_code_instructions>",
      "<user_request>\nMine\n</user_request>\n\n<t3_code_instructions>\nMine too\n</t3_code_instructions>",
      `${wrappedAcp}\nWhat is this?</runtime_info>`,
      wrappedAcp.replace("\n</t3_code", "\nWhy did you run this command?\n</t3_code"),
      wrappedAcp.replace("\n\n[LibraOS Next ", "\nWhy did you run this command?\n\n[LibraOS Next "),
    ]) {
      assert.equal(stripT3PromptInstructions(own), own);
    }

    const prose = "Why does <t3_code_instructions> show up in chat?";
    assert.equal(stripT3PromptInstructions(prose), prose);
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
      "Otherwise don't ask for confirmation",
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

  it("take no accepted offer for a running worker, and chain nothing onto an unfinished task", () => {
    for (const part of [
      "an accepted offer is not a started worker",
      "only once it has ended with a branch",
      "not that it is running",
      "say instead that the work has not started",
    ]) {
      assert.include(cloud, part);
    }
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

describe("Requests for workers or parallel work", () => {
  it("reach Engine after a plan and a yes, with or without orchestration tools", () => {
    for (const orchestration of [true, false]) {
      const text = t3InstructionSections(orchestration).join("\n\n");
      for (const part of [
        "they mean LibraOS Engine tasks, never native subagents",
        "Start nothing until the user has seen the plan and said yes",
        `budget (${DEFAULT_AGENTD_BUDGET} unless`,
        "one agentd `handoff_plan` call",
        "A change the user asks for gets a new plan",
        "Report in one table: task, branch, check, own estimated cost, and the plan's total",
        "Work the user wants done here stays here. No agentd tools: do it here and say so in one line",
      ]) {
        assert.include(text, part);
      }
    }
  });

  it("ride on a message as a plan-only note with the person's budget", () => {
    const note = parallelWorkNote("45m,$3");
    for (const part of [
      "the user asks for workers, background work or several pieces",
      "or for a change to such a plan you showed",
      'the user agrees to the plan you last showed ("go")',
      "edit nothing and start no subagent",
      "budget 45m,$3",
      "one agentd `handoff_plan` call",
      "For any other message, and for work the user wants done here, ignore this note",
    ]) {
      assert.include(note, part);
    }
  });
});

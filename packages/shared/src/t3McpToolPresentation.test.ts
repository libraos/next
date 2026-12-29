import { describe, expect, it } from "vite-plus/test";

import {
  T3_MCP_TOOL_NAMES,
  normalizeLegacyAppMcpAllowedTool,
  normalizeLegacyAppMcpToolList,
  resolveT3McpSummaryAction,
  resolveT3McpToolPresentation,
} from "./t3McpToolPresentation.ts";

describe("resolveT3McpToolPresentation", () => {
  it("recognizes every LibraOS Next tool across provider prefixes and completion suffixes", () => {
    for (const tool of T3_MCP_TOOL_NAMES) {
      const presentation = resolveT3McpToolPresentation(tool);
      for (const prefix of [
        "mcp__libraos-next__",
        "mcp__libraos_next__",
        "mcp__libraos_next_direct__",
        "libraos-next-direct.",
        "libraos-next.",
        "mcp__agentd-desktop__",
        "mcp__agentd-next__",
        "mcp__agentd_next__",
        "agentd-next-direct.",
        "agentd-next.",
        "mcp__t3-code__",
        "mcp__t3_code__",
        "mcp__t3code__",
        "T3-code.",
        "t3code.",
        "t3-code-direct.",
        "mcp__t3_code_direct__",
        "t3_code/",
        "t3code:",
        "mcp_t3-code_",
        "T3 Code ",
        "t3-code · ",
      ]) {
        expect(resolveT3McpToolPresentation(`${prefix}${tool} completed`), tool).toEqual(
          presentation,
        );
      }
      expect(resolveT3McpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });

  it("resolves the legacy t3_-prefixed names that stored history still carries", () => {
    for (const legacy of [
      "agentd-next-c26f2f1fb6fbbcc2_worktree_status",
      "agentd-next-d4ecfe87-382d-47a5-80cc-e86859fc985e_worktree_status",
      "agentd-next-thread_opencode2-adapter_worktree_status",
      "mcp__t3-code__t3_thread_list",
      "t3-code-direct.t3_thread_wait",
      "t3_project_read",
      "t3-code-thread_opencode2-adapter_t3_worktree_status",
    ]) {
      expect(resolveT3McpToolPresentation(legacy), legacy).not.toBeNull();
    }
    expect(resolveT3McpToolPresentation("mcp__t3-code__t3_thread_list")).toEqual(
      resolveT3McpToolPresentation("mcp__libraos-next__thread_list"),
    );
  });
});

describe("normalizeLegacyAppMcpAllowedTool", () => {
  it("rewrites stored allow-list entries naming the legacy server or tools", () => {
    expect(normalizeLegacyAppMcpAllowedTool("mcp__t3-code__*")).toBe("mcp__libraos-next__*");
    expect(normalizeLegacyAppMcpAllowedTool("mcp__t3-code__t3_thread_list")).toBe(
      "mcp__libraos-next__thread_list",
    );
    expect(normalizeLegacyAppMcpAllowedTool("mcp__t3-code__html_render")).toBe(
      "mcp__libraos-next__html_render",
    );
    for (const server of ["agentd-next", "agentd_next", "agentd-desktop", "t3-code"]) {
      expect(normalizeLegacyAppMcpAllowedTool(`mcp__${server}__thread_list`), server).toBe(
        "mcp__libraos-next__thread_list",
      );
      // A rule can also name the whole server.
      expect(normalizeLegacyAppMcpAllowedTool(`mcp__${server}`)).toBe("mcp__libraos-next");
      expect(normalizeLegacyAppMcpAllowedTool(`mcp__${server}*`)).toBe("mcp__libraos-next*");
    }
    expect(normalizeLegacyAppMcpAllowedTool("mcp__libraos-next__thread_list")).toBe(
      "mcp__libraos-next__thread_list",
    );
    expect(normalizeLegacyAppMcpAllowedTool("mcp__agentd-next-notes__add")).toBe(
      "mcp__agentd-next-notes__add",
    );
    expect(normalizeLegacyAppMcpAllowedTool("mcp__other__t3_x")).toBe("mcp__other__t3_x");
    expect(normalizeLegacyAppMcpAllowedTool("Read")).toBe("Read");
  });
});

describe("a person's server with a name like the app's", () => {
  it.each([
    "libraos-next-2_thread_list",
    "agentd-next-2_thread_list",
    "mcp__libraos-next-2__queue",
    "my-libraos-next_thread_list",
    "my-libraos-next-2_thread_list",
    "my-libraos-next.thread_list",
    "mcp__my-libraos-next__thread_list",
  ])("does not present %s as the app's tool", (name) => {
    expect(resolveT3McpToolPresentation(name)).toBeNull();
  });

  it("still presents a thread server's tool", () => {
    expect(resolveT3McpToolPresentation("libraos-next-c26f2f1fb6fbbcc2_thread_list")).toEqual(
      resolveT3McpToolPresentation("mcp__libraos-next__thread_list"),
    );
  });
});

describe("normalizeLegacyAppMcpToolList", () => {
  it("keeps the sign of Pi's added and removed tools", () => {
    expect(
      normalizeLegacyAppMcpToolList("-mcp__agentd-next__delegate_task,+mcp__t3-code__t3_queue"),
    ).toBe("-mcp__libraos-next__delegate_task,+mcp__libraos-next__queue");
  });

  it("rewrites the earlier names inside a launch argument's list and nothing else", () => {
    expect(
      normalizeLegacyAppMcpToolList(
        "Bash(git *),mcp__agentd-next__delegate_task mcp__t3-code__t3_queue, mcp__docs__read",
      ),
    ).toBe(
      "Bash(git *),mcp__libraos-next__delegate_task mcp__libraos-next__queue, mcp__docs__read",
    );
  });
});

describe("resolveT3McpSummaryAction", () => {
  it("summarizes an action tool by the action each call ran", () => {
    expect(resolveT3McpSummaryAction("mcp__t3-code__queue", { action: "list" })).toBe("queue-list");
    expect(resolveT3McpSummaryAction("queue", { action: "edit" })).toBe("queue-edit");
    expect(resolveT3McpSummaryAction("thread_transfer", { action: "status" })).toBe(
      "thread-transfers",
    );
    expect(resolveT3McpSummaryAction("thread_configure", {})).toBe("thread-configuration");
    expect(
      resolveT3McpSummaryAction("thread_configure", {
        toolName: "thread_configure",
        args: { modelSelection: { provider: "codex", model: "gpt-5" } },
      }),
    ).toBe("thread-configure");
    expect(resolveT3McpSummaryAction("schedule_task", { scheduledTaskId: "task-1" })).toBe(
      "schedule-update",
    );
    expect(resolveT3McpSummaryAction("delegate_task", { task: "x" })).toBe("delegate");
  });
});

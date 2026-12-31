import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Command from "effect/cli/Command";

import { makeCli } from "../binCli.ts";
import { resolveFeedbackSubject } from "./FeedbackReport.ts";

const listedPaths = (command: Command.Command.Any, prefix: string): ReadonlyArray<string> => {
  const path = prefix === "" ? command.name : `${prefix} ${command.name}`;
  return [
    path,
    ...command.subcommands.flatMap((group) =>
      group.commands
        .filter((child) => !child.unlisted)
        .flatMap((child) => listedPaths(child, path)),
    ),
  ];
};

describe("resolveFeedbackSubject", () => {
  it.effect("keeps every listed libraos command as the subject", () =>
    Effect.gen(function* () {
      const paths = listedPaths(yield* makeCli({ cloudEnabled: true }), "");
      expect(paths).toContain("libraos thread send");
      expect(paths.filter((path) => resolveFeedbackSubject(path, []) !== path)).toEqual([]);
    }),
  );

  it.each(["libraos", "lnext", "libraos-next", "agentd-next", "t3"])(
    "stores a command named by %s under libraos",
    (name) => {
      expect(resolveFeedbackSubject(name, [])).toBe("libraos");
      expect(resolveFeedbackSubject(`${name} thread send`, [])).toBe("libraos thread send");
    },
  );

  it("resolves an unlisted T3 tool under single- or double-underscore prefixes", () => {
    const tools = ["feedback", "tool_search", "tool_call"];
    for (const [name, subject] of [
      ["mcp_t3-code_tool_search", "tool_search"],
      ["t3-code_t3_feedback", "feedback"],
      ["mcp__libraos-next__feedback", "feedback"],
      ["libraos-next-c26f2f1fb6fbbcc2_feedback", "feedback"],
      ["mcp__agentd-next__feedback", "feedback"],
      ["agentd-next-c26f2f1fb6fbbcc2_feedback", "feedback"],
      ["t3-code-direct.tool_call", "tool_call"],
      ["mcp_t3-code_not_a_tool", "general"],
      ["t3-code-thread_1_not_a_tool", "general"],
      ["agentd-next-thread_1_feedback", "feedback"],
      // A person's own server, not a thread's.
      ["libraos-next-2_feedback", "general"],
      ["agentd-next-2_feedback", "general"],
      ["my-libraos-next_feedback", "general"],
      ["mcp__my-libraos-next__feedback", "general"],
    ] as const) {
      expect(resolveFeedbackSubject(name, tools), name).toBe(subject);
    }
  });
});

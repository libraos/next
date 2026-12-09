import { describe, expect, it } from "@effect/vitest";
import type { Command } from "effect/cli";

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
  it("keeps every listed lnext command as the subject, under any of the command's names", () => {
    const paths = listedPaths(makeCli({ cloudEnabled: true }), "");
    expect(paths).toContain("lnext thread send");
    for (const name of ["lnext", "libraos-next", "agentd-next", "t3"]) {
      const named = (path: string) => path.replace(/^lnext/u, name);
      expect(paths.filter((path) => resolveFeedbackSubject(named(path), []) !== path)).toEqual([]);
    }
  });
});

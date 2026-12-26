// oxlint-disable effecttsgo/node-builtin-import -- Reads the repository's task file and root scripts.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

const root = NodePath.resolve(import.meta.dirname, "..");
const read = (file: string) => NodeFS.readFileSync(NodePath.join(root, file), "utf8");

// A check that names a missing task keeps every worker waiting until its budget is spent.
it("the task file's check runs root scripts that exist, with -w so a missing one fails", () => {
  const check: string = JSON.parse(/^check = (".*")$/m.exec(read(".agentd/tasks.toml"))![1]!);
  const scripts = Object.keys(JSON.parse(read("package.json")).scripts);
  const runs = [...check.matchAll(/\bvp run ([^&|;]+)/g)].map((match) => match[1]!.trim());

  expect(runs).not.toEqual([]);
  for (const run of runs) {
    const [flag, task] = run.split(/\s+/);
    expect(flag, `vp run ${run}`).toBe("-w");
    expect(scripts).toContain(task);
  }
});

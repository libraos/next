// @effect-diagnostics nodeBuiltinImport:off - Runs the release workflow's Engine check against stand-in Engines.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

// .github/workflows/release.yml runs this script on the agentd release it bundles.
const root = NodePath.resolve(import.meta.dirname, "..");
const script = NodePath.join(root, "agentd/scripts/engine-workspace-commands.sh");
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => NodeFSP.rm(dir, { recursive: true, force: true })));
});

const ALL = "open list stop wake rm dash ssh tasks task new set check defaults credential";
// What `workspace` answers in the published v0.1.32, the latest release at the time.
const V0_1_32 = "open list stop wake rm dash ssh";

/** An Engine that prints usage for `workspace SUB --help` of the given subcommands, as Engine does. */
const engine = async (subcommands: string) => {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "agentd-engine-"));
  dirs.push(dir);
  const path = NodePath.join(dir, "agentd");
  await NodeFSP.writeFile(
    path,
    `#!/usr/bin/env bash
case " ${subcommands} " in
  *" $2 "*) echo "usage: libraos-engine workspace $2 NAME"; echo "$LIBRAOS_CORE_ROOT" >> "${dir}/roots" ;;
  *) echo "unknown command workspace $2" >&2; exit 2 ;;
esac
`,
    { mode: 0o755 },
  );
  return { path, roots: NodePath.join(dir, "roots") };
};

const run = (path: string) =>
  NodeChildProcess.spawnSync("bash", [script, path], { cwd: root, encoding: "utf8" });

describe("agentd/scripts/engine-workspace-commands.sh", () => {
  it("passes an Engine with every workspace command the app runs, asked in an empty root", async () => {
    const { path, roots } = await engine(ALL);
    const result = run(path);
    expect(result.status).toBe(0);
    const asked = NodeFS.readFileSync(roots, "utf8").trim().split("\n");
    expect(asked).toHaveLength(14);
    expect(new Set(asked).size).toBe(1);
    expect(asked[0]).not.toBe("");
    expect(NodeFS.existsSync(asked[0] ?? "")).toBe(false);
  });

  it("fails v0.1.32, naming the task and credential commands it lacks", async () => {
    const { path } = await engine(V0_1_32);
    const result = run(path);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      "workspace tasks, workspace task, workspace new, workspace set, workspace check, workspace defaults, workspace credential.",
    );
  });

  it("is what the release checks the bundled agentd with", () => {
    const workflow = NodeFS.readFileSync(
      NodePath.join(root, ".github/workflows/release.yml"),
      "utf8",
    );
    expect(workflow).toContain("agentd/scripts/engine-workspace-commands.sh\n");
    expect(workflow).toContain(
      'bash agentd/scripts/engine-workspace-commands.sh "$dir/agentd-linux-amd64"',
    );
  });
});

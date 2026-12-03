// @effect-diagnostics nodeBuiltinImport:off - Runs the real Knip CLI against a disposable on-disk project.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import { expect, it } from "vite-plus/test";

// What knip-schemas.ts looks for on an Effect schema's type; knip-schemas.test.ts
// checks real Effect schemas. Type-checking Effect itself slowed every uncached run here.
const SCHEMA = `{ readonly "~effect/Schema/Schema": "~effect/Schema/Schema" }`;

// Each knip-check run starts Node, Knip and a TypeScript worker, so these tests
// keep their runs few: CI runs them beside other packages' tests.
const withProject = (files: Record<string, string>, test: (project: Project) => void) => {
  // knip-check caches only inside a git checkout, so the project lives in this one.
  const cwd = NodeFS.mkdtempSync(NodePath.join(import.meta.dirname, ".knip-test-"));
  const cache = NodePath.join(cwd, "node_modules");
  const write = (file: string, content: string) => {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(cwd, file)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(cwd, file), content);
  };
  const run = () => {
    const result = NodeChildProcess.spawnSync(
      NodeProcess.execPath,
      [NodePath.join(import.meta.dirname, "knip-check.ts"), "--cwd", cwd],
      { encoding: "utf8" },
    );
    return { status: result.status, output: result.stdout + result.stderr };
  };
  // Sets the caches aside rather than deleting them, so the next run is still a cached one.
  const uncached = () => {
    const aside = `${cwd}-cache`;
    NodeFS.renameSync(cache, aside);
    try {
      return run();
    } finally {
      NodeFS.rmSync(cache, { recursive: true, force: true });
      NodeFS.renameSync(aside, cache);
    }
  };
  try {
    write("package.json", JSON.stringify({ private: true, workspaces: ["apps/*"] }));
    write(
      "knip.json",
      JSON.stringify({
        // As in knip.jsonc.
        rules: { types: "off", nsTypes: "off" },
        workspaces: { "apps/web": { entry: ["main.ts"], project: ["**/*.ts"] } },
      }),
    );
    write("apps/web/package.json", JSON.stringify({ name: "web", type: "module" }));
    write(
      "apps/web/tsconfig.json",
      JSON.stringify({ compilerOptions: { module: "ESNext", moduleResolution: "Bundler" } }),
    );
    write(
      "apps/web/main.ts",
      `
      import "./entry";
      const kept: import("./shape/index").Shape | undefined = undefined;
      console.log(kept);
    `,
    );
    write("apps/web/entry.ts", `export const Value = null as unknown as import("./shape").Shape;`);
    write("apps/web/shape/index.ts", `export type Shape = ${SCHEMA};`);
    for (const [file, content] of Object.entries(files)) write(file, content);
    test({ write, run, uncached });
  } finally {
    NodeFS.rmSync(cwd, { recursive: true, force: true });
    NodeFS.rmSync(`${cwd}-cache`, { recursive: true, force: true });
  }
};

interface Project {
  readonly write: (file: string, content: string) => void;
  readonly run: () => { status: number | null; output: string };
  readonly uncached: () => { status: number | null; output: string };
}

it("agrees with an uncached run after a new file takes over an import", () => {
  withProject({}, ({ write, run, uncached }) => {
    const first = run();
    expect(first.status, first.output).toBe(0);
    // A second run answers from both caches.
    expect(run()).toEqual(first);

    // "./shape" now resolves here; entry.ts and shape/index.ts are untouched.
    write("apps/web/shape.ts", `export type Shape = { id: number };`);
    const takenOver = run();
    expect(takenOver.status, takenOver.output).toBe(1);
    expect(takenOver.output).toContain("Value");
    expect(takenOver.output).not.toContain("shape.ts");
    expect(takenOver).toEqual(uncached());
  });
});

it("agrees with an uncached run after an imported type changes", () => {
  withProject(
    { "apps/web/shape.ts": `export type Shape = { id: number };` },
    ({ write, run, uncached }) => {
      const first = run();
      expect(first.status, first.output).toBe(1);
      expect(first.output).toContain("Value");

      // Only a file that entry.ts imports changes.
      write("apps/web/shape.ts", `export type Shape = ${SCHEMA};`);
      const schemaAgain = run();
      expect(schemaAgain.status, schemaAgain.output).toBe(0);
      expect(schemaAgain).toEqual(uncached());
    },
  );
});

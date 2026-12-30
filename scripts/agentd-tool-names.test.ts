// oxlint-disable effecttsgo/node-builtin-import -- reads the checked-in sources synchronously at module load
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { assert, describe, it } from "@effect/vitest";
import ts from "typescript-legacy";

// Our app tools have no `t3_` prefix (agentd/patches/85-rebrand-t3-leftovers.md), upstream's do. An
// upstream sync brings back text that sends a model to a tool its session does not have.
const root = NodePath.resolve(import.meta.dirname, "..");
const TOOLKITS = NodePath.join(root, "apps/server/src/mcp/toolkits");

/** A toolkit is callable, so `typeof` says "function". */
const isToolkit = (
  value: unknown,
): value is { readonly tools: Readonly<Record<string, unknown>> } =>
  (typeof value === "function" || (typeof value === "object" && value !== null)) &&
  "tools" in value &&
  typeof value.tools === "object" &&
  value.tools !== null;

/**
 * The names the server registers: its toolkits', and `tool_call`, which `McpHttpServer.ts` adds on
 * its own. A tool behind a flag counts.
 */
const registeredTools = async (): Promise<ReadonlySet<string>> => {
  const exposure = await import(NodePath.join(root, "apps/server/src/mcp/McpToolExposure.ts"));
  const names = new Set<string>([exposure.TOOL_CALL]);
  for (const directory of NodeFS.readdirSync(TOOLKITS)) {
    const path = NodePath.join(TOOLKITS, directory, "tools.ts");
    if (!NodeFS.existsSync(path)) continue;
    const module: Record<string, unknown> = await import(path);
    for (const value of Object.values(module)) {
      if (isToolkit(value)) for (const name of Object.keys(value.tools)) names.add(name);
    }
  }
  return names;
};

/** String, template and JSX text of a source file: no comment, identifier or regular expression. */
const textsOf = (path: string, source: string): ReadonlyArray<string> => {
  if (!/\.[cm]?[jt]sx?$/.test(path)) return [source];
  const texts: Array<string> = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) {
      texts.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(path, source, ts.ScriptTarget.Latest));
  return texts;
};

/** Sources whose strings are shell scripts: `t3_` starts the scripts' own functions and variables. */
const SHELL_SCRIPTS = [
  "apps/desktop/src/app/DesktopCliShim.ts",
  "apps/server/src/project/ProjectSetupScriptRunner.ts",
  "packages/ssh/src/tunnel.ts",
];

/** Prompt tags that keep upstream's names. */
const PROMPT_TAGS = new Set([
  "t3_code_instructions",
  "t3_code_orchestration_instructions",
  "t3_context",
]);

/**
 * `t3_` names in the text that no tool has. In prose every such name counts, since a sync can also
 * bring a tool we do not have. Elsewhere (a metric, a cookie, a native resource) it counts only
 * when the tool exists without the prefix. A name also counts after a server's (`mcp__server__`).
 */
const unregisteredToolNames = (
  path: string,
  source: string,
  registered: ReadonlySet<string>,
): ReadonlyArray<string> => {
  const hasProse = /\.([cm]?[jt]sx?|mdx?)$/.test(path) && !SHELL_SCRIPTS.includes(path);
  return textsOf(path, source).flatMap((text) =>
    [...text.matchAll(/(<\/?)?(?<=\b|__)(t3_\w+)/g)]
      .filter(([, tag, name]) => tag === undefined || !PROMPT_TAGS.has(name!))
      .map(([, , name]) => name!)
      .filter(
        (name) =>
          !registered.has(name) &&
          (registered.has(name.slice("t3_".length)) || (hasProse && /\s/.test(text.trim()))),
      ),
  );
};

/** What the app says to a model or a person, and the guides and skills it links to. */
const TEXT_ROOTS = ["apps", "packages", "skills", "docs/user"];
/** Tests, recorded transcripts and build scripts. */
const NOT_SHIPPED = /\.(?:test|testkit)\.|\/(?:test|testkit|stories|fixtures|scripts)\//;
/** Maps the names in stored history and allow lists to today's, so it may spell old ones. */
const LEGACY_NAMES = "packages/shared/src/t3McpToolPresentation.ts";

const registered = await registeredTools();

describe("app tool names in text", () => {
  it("reads the registered tools", () => {
    for (const name of ["thread_send", "queue", "html_render", "tool_call", "t3_widget_set"]) {
      assert.isTrue(registered.has(name), name);
    }
    assert.isFalse(registered.has("t3_thread_send"));
  });

  it("flags a prefixed name in text, not in comments, tags or other identifiers", () => {
    const find = (source: string, path = "a.tsx") =>
      unregisteredToolNames(path, source, registered);
    assert.deepStrictEqual(find('const a = "Call t3_thread_read first.";'), ["t3_thread_read"]);
    assert.deepStrictEqual(find("const a = `${id}: call \\`t3_queue\\` with ${id}`;"), [
      "t3_queue",
    ]);
    assert.deepStrictEqual(find("const a = <p>Uses t3_theme_read here</p>;"), ["t3_theme_read"]);
    assert.deepStrictEqual(find('const a = ["t3_thread_send"];'), ["t3_thread_send"]);
    assert.deepStrictEqual(find('const a = "Call t3_no_such_tool now.";'), ["t3_no_such_tool"]);
    assert.deepStrictEqual(find("Pass the id from `t3_project_list`.", "a.md"), [
      "t3_project_list",
    ]);
    assert.deepStrictEqual(find('{"k":"Call t3_thread_read."}', "a.json"), ["t3_thread_read"]);
    assert.deepStrictEqual(find('// t3_thread_read\nconst a = "Call thread_read.";'), []);
    assert.deepStrictEqual(find('const a = "Call t3_widget_set.";'), []);
    assert.deepStrictEqual(find("const a = /t3_thread_read now/;"), []);
    assert.deepStrictEqual(find('const a = "<t3_context> text </t3_context>";'), []);
    assert.deepStrictEqual(find('const a = "Call <t3_thread_read> now.";'), ["t3_thread_read"]);
    assert.deepStrictEqual(find('const a = "Call t3_widget_set2.";'), ["t3_widget_set2"]);
    assert.deepStrictEqual(find('const a = "mcp__agentd-next__t3_queue";'), ["t3_queue"]);
    assert.deepStrictEqual(find('const a = "t3_runs_total";'), []);
  });

  it("names only registered tools in shipped text", () => {
    const files = NodeChildProcess.execFileSync(
      "git",
      ["grep", "-lIE", "t3_[a-z]", "--", ...TEXT_ROOTS],
      { cwd: root, encoding: "utf8" },
    )
      .split("\n")
      .filter((path) => path !== "" && path !== LEGACY_NAMES && !NOT_SHIPPED.test(path));
    const found = files.flatMap((path) =>
      unregisteredToolNames(
        path,
        NodeFS.readFileSync(NodePath.join(root, path), "utf8"),
        registered,
      ).map((name) => `${path}: ${name}`),
    );
    assert.deepStrictEqual(found, []);
  });
});

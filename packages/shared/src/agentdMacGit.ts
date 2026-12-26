// oxlint-disable effecttsgo/node-builtin-import -- asked where shell.ts looks for Xcode's Git, which is synchronous.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

/** What Git's command becomes on a Mac that has none: it never exists, so starting it fails. */
export const NO_MACOS_GIT = "/usr/bin/git-needs-the-command-line-tools";

const printDeveloperDirectory = (env: NodeJS.ProcessEnv) =>
  NodeChildProcess.execFileSync("/usr/bin/xcode-select", ["--print-path"], {
    encoding: "utf8",
    env,
    timeout: 5_000,
    stdio: ["ignore", "pipe", "ignore"],
  });

/**
 * Whether this Mac has neither Xcode nor the command line tools. /usr/bin/git and xcrun then only
 * open Apple's installer window, each time they start; xcode-select never does (core#2187).
 */
export function lacksDeveloperTools(
  env: NodeJS.ProcessEnv,
  print: (env: NodeJS.ProcessEnv) => string = printDeveloperDirectory,
): boolean {
  let directory: string;
  try {
    directory = print(env).trim();
  } catch (error) {
    // It answered that there are none; without an exit status it didn't answer.
    return typeof (error as { readonly status?: unknown }).status === "number";
  }
  return !NodeFS.existsSync(directory);
}

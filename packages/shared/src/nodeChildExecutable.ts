import * as Effect from "effect/Effect";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- One stat, read by spawn sites that carry no FileSystem.
import * as NodeFS from "node:fs";

import * as HostProcess from "./HostProcess.ts";

const MAC_APP_EXECUTABLE = /^(.+\.app)\/Contents\/MacOS\/([^/]+)$/;

/** The Helper next to a macOS app's own executable, whether or not it exists. */
export const macHelperExecutablePath = (
  execPath: string,
  platform: NodeJS.Platform,
): string | undefined => {
  if (platform !== "darwin") return undefined;
  const match = MAC_APP_EXECUTABLE.exec(execPath);
  if (match === null) return undefined;
  const [, bundle, name] = match;
  return `${bundle}/Contents/Frameworks/${name} Helper.app/Contents/MacOS/${name} Helper`;
};

/**
 * The executable a child Node script runs on. On macOS the app's own executable run as Node checks
 * in with LaunchServices as a foreground app once the script sets `process.title`, which leaves a
 * Dock tile that opens Terminal (libraos/core#1366). The bundle's Helper is LSUIElement and does not.
 */
export const NodeChildExecutablePath = Effect.gen(function* () {
  const execPath = yield* HostProcess.ExecutablePath;
  const helper = macHelperExecutablePath(execPath, yield* HostProcess.Platform);
  if (helper === undefined) return execPath;
  return NodeFS.existsSync(helper) ? helper : execPath;
});

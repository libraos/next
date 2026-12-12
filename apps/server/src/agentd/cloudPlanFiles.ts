import { AgentdCommandError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

import type { ProcessRunner } from "../processRunner.ts";

// The files a subscription plan runs on, on this host. The app writes only the Claude token a
// person pasted; Codex's auth.json is Codex's own and is never opened here, only found. agentd's
// `config set` checks either file before it points at it.

/** The token `claude setup-token` prints, alone: agentd refuses any other in the file. */
export const CLAUDE_SETUP_TOKEN = /^sk-ant-oat[A-Za-z0-9_-]{8,4000}$/;

const failed = (message: string) => new AgentdCommandError({ message, notSetUp: false });

export const makeCloudPlanFiles = (deps: {
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly runProcess: ProcessRunner["Service"]["run"];
  readonly platform: string;
  readonly home: string | null;
  readonly env: NodeJS.ProcessEnv;
  readonly username: string | null;
}) => {
  const { fs, path, runProcess, platform, home, env, username } = deps;
  const dir = home === null ? null : path.join(home, ".config", "libraos");
  const claudeTokenFile = dir === null ? null : path.join(dir, "claude-setup-token");

  // Codex reads CODEX_HOME, else ~/.codex. A sign-in kept in the system keyring has no file.
  const codexSignIn = Effect.gen(function* () {
    const codexHome = env.CODEX_HOME?.trim();
    const folder =
      codexHome !== undefined && codexHome !== ""
        ? path.isAbsolute(codexHome)
          ? codexHome
          : null
        : home === null
          ? null
          : path.join(home, ".codex");
    if (folder === null) return null;
    const file = path.join(folder, "auth.json");
    const info = yield* fs.stat(file).pipe(Effect.option);
    return info._tag === "Some" && info.value.type === "File" ? file : null;
  });

  // A new file has inherited entries only, so dropping inheritance and granting the person leaves
  // the person alone. Windows ignores the creation mode, hence the ACL before the token goes in.
  const restrictToUser = Effect.fn("CloudPlanFiles.restrictToUser")(function* (file: string) {
    if (platform !== "win32") return yield* fs.chmod(file, 0o600);
    const user = username ?? env.USERNAME;
    if (!user) return yield* failed("no user name for its permissions");
    const result = yield* runProcess({
      command: "icacls",
      args: [file, "/inheritance:r", "/grant:r", `${user}:F`],
      timeout: "30 seconds",
      maxOutputBytes: 64 * 1024,
    });
    if (result.code !== 0) return yield* failed((result.stderr || result.stdout).trim());
  });

  /**
   * Saves a pasted token in its own file, private before it holds the token, and returns its path.
   * Written beside it first and moved over it, so a failed save leaves an earlier token whole.
   */
  const writeClaudeToken = Effect.fn("CloudPlanFiles.writeClaudeToken")(function* (token: string) {
    if (dir === null || claudeTokenFile === null)
      return yield* failed(
        "Couldn’t find your home folder on this machine, so the token wasn’t saved.",
      );
    const temporary = `${claudeTokenFile}.new`;
    yield* Effect.gen(function* () {
      yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 });
      yield* fs.remove(temporary, { force: true });
      yield* fs.writeFile(temporary, new Uint8Array(), { mode: 0o600, flag: "wx" });
      yield* restrictToUser(temporary);
      yield* fs.writeFile(temporary, new TextEncoder().encode(`${token}\n`), { mode: 0o600 });
      yield* fs.rename(temporary, claudeTokenFile);
    }).pipe(
      Effect.tapError(() => fs.remove(temporary, { force: true }).pipe(Effect.ignore)),
      // The reason names the file, never what it holds.
      Effect.mapError((error) =>
        error._tag === "AgentdCommandError"
          ? failed(
              `Couldn’t keep ${temporary} private, so the token wasn’t saved: ${error.message}`,
            )
          : failed(
              `Couldn’t save the token in ${claudeTokenFile}. Check that folder, then try again.`,
            ),
      ),
    );
    return claudeTokenFile;
  });

  const removeClaudeToken = Effect.suspend(() =>
    claudeTokenFile === null ? Effect.void : fs.remove(claudeTokenFile, { force: true }),
  ).pipe(Effect.ignore);

  return { codexSignIn, writeClaudeToken, removeClaudeToken };
};

export type CloudPlanFiles = ReturnType<typeof makeCloudPlanFiles>;

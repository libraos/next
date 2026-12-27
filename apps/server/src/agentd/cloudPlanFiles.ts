// oxlint-disable-next-line effecttsgo/node-builtin-import -- a random file name, as submissions use.
import * as NodeCrypto from "node:crypto";

import { AgentdCommandError } from "@t3tools/contracts/agentd";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

import type { ProcessRunner } from "../processRunner.ts";

// The files a subscription plan runs on, on this host. The app writes only the Claude token a
// person pasted; Codex's auth.json is Codex's own and is never opened here, only found. agentd's
// `config set` checks either file before it points at it.

/** The token `claude setup-token` prints, alone: agentd refuses any other in the file. */
export const CLAUDE_SETUP_TOKEN = /^sk-ant-oat[A-Za-z0-9_-]{8,4000}$/;

const TOKEN_FILE = /^claude-setup-token-[a-f0-9]{16}$/;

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
   * Saves a pasted token in a new file of its own, private before it holds the token, and returns
   * its path. The file agentd reads now is never touched: it stays in use until agentd takes this.
   */
  const writeClaudeToken = Effect.fn("CloudPlanFiles.writeClaudeToken")(function* (token: string) {
    if (dir === null)
      return yield* failed(
        "Couldn’t find your home folder on this machine, so the token wasn’t saved.",
      );
    const file = path.join(dir, `claude-setup-token-${NodeCrypto.randomBytes(8).toString("hex")}`);
    yield* Effect.gen(function* () {
      yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 });
      yield* fs.writeFile(file, new Uint8Array(), { mode: 0o600, flag: "wx" });
      yield* restrictToUser(file);
      yield* fs.writeFile(file, new TextEncoder().encode(`${token}\n`), { mode: 0o600 });
    }).pipe(
      Effect.tapError(() => fs.remove(file, { force: true }).pipe(Effect.ignore)),
      // The reason names the file, never what it holds.
      Effect.mapError((error) =>
        error._tag === "AgentdCommandError"
          ? failed(`Couldn’t keep ${file} private, so the token wasn’t saved: ${error.message}`)
          : failed(`Couldn’t save the token in ${dir}. Check that folder, then try again.`),
      ),
    );
    return file;
  });

  /** Removes a token file this app saved; any other, such as one the person chose, stays. */
  const removeClaudeToken = (file: string) =>
    dir !== null && path.dirname(file) === dir && TOKEN_FILE.test(path.basename(file))
      ? fs.remove(file, { force: true }).pipe(Effect.ignore)
      : Effect.void;

  return { codexSignIn, writeClaudeToken, removeClaudeToken };
};

export type CloudPlanFiles = ReturnType<typeof makeCloudPlanFiles>;

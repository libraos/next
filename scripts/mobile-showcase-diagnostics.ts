// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers, effecttsgo/global-fetch, effecttsgo/global-date -- Host-side simulator automation, like mobile-showcase.ts.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";

const COMMAND_TIMEOUT_MS = 30_000;
const LOG_TIMEOUT_MS = 120_000;
// Covers both 120 s waits for the first scene.
const LOG_WINDOW = "6m";
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

interface CommandResult {
  readonly output: string;
  readonly problem: string | null;
}

/** Never rejects. Keeps the end of the output, also when the command fails or hangs. */
function runBounded(
  command: string,
  args: ReadonlyArray<string>,
  timeoutMs = COMMAND_TIMEOUT_MS,
): Promise<CommandResult> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let stderr = "";
    const child = NodeChildProcess.spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    const finish = (problem: string | null) => {
      clearTimeout(timer);
      resolve({
        output: Buffer.concat(chunks).subarray(-MAX_OUTPUT_BYTES).toString("utf8"),
        problem: problem && [problem, stderr.trim()].filter(Boolean).join(": "),
      });
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      child.stdout.destroy();
      child.stderr.destroy();
      finish(`no result within ${timeoutMs}ms`);
    }, timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      while (chunks[0] && size - chunks[0].length >= MAX_OUTPUT_BYTES) {
        size -= chunks[0].length;
        chunks.shift();
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-2_000);
    });
    child.once("error", (error) => finish(error.message));
    child.once("close", (code, signal) =>
      finish(code === 0 ? null : `failed with ${signal ?? `code ${String(code)}`}`),
    );
  });
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Never rejects: a diagnostic that fails must not replace the capture's own error. */
async function attempt(label: string, collect: () => Promise<void>): Promise<void> {
  try {
    await collect();
  } catch (error) {
    NodeProcess.stderr.write(`Could not collect the ${label}: ${errorText(error)}\n`);
  }
}

export function saveIosScreenshot(
  udid: string,
  destination: string,
  displayArgs: ReadonlyArray<string>,
): Promise<void> {
  return attempt("simulator screenshot", async () => {
    await NodeFSP.mkdir(NodePath.dirname(destination), { recursive: true });
    const { problem } = await runBounded("xcrun", [
      "simctl",
      "io",
      udid,
      "screenshot",
      ...displayArgs,
      destination,
    ]);
    if (problem) throw new Error(problem);
  });
}

async function describeProcess(udid: string, bundleId: string): Promise<string> {
  const { output, problem } = await runBounded("xcrun", [
    "simctl",
    "spawn",
    udid,
    "launchctl",
    "list",
  ]);
  if (problem) return `unknown (${problem})`;
  const line = output.split("\n").find((entry) => entry.includes(`UIKitApplication:${bundleId}[`));
  if (!line) return "not running";
  return /^\d+\s/u.test(line) ? `running (${line.trim()})` : `not running (${line.trim()})`;
}

async function describeFile(path: string): Promise<string> {
  try {
    return JSON.stringify((await NodeFSP.readFile(path, "utf8")).slice(0, 2_000));
  } catch (error) {
    return errorText(error);
  }
}

async function describeContainerFiles(
  udid: string,
  bundleId: string,
  containerFiles: ReadonlyArray<string>,
): Promise<string[]> {
  const { output, problem } = await runBounded("xcrun", [
    "simctl",
    "get_app_container",
    udid,
    bundleId,
    "data",
  ]);
  return await Promise.all(
    containerFiles.map(async (file) => {
      const content = problem
        ? `unknown (${problem})`
        : await describeFile(NodePath.join(output.trim(), file));
      return `${file}: ${content}`;
    }),
  );
}

async function describeEmbeddedBundle(udid: string, bundleId: string): Promise<string> {
  const { output, problem } = await runBounded("xcrun", [
    "simctl",
    "get_app_container",
    udid,
    bundleId,
    "app",
  ]);
  if (problem) return `unknown (${problem})`;
  try {
    const present = (await NodeFSP.readdir(output.trim())).includes("main.jsbundle");
    return `${present ? "present" : "absent"} in ${output.trim()}`;
  } catch (error) {
    return `unknown (${errorText(error)})`;
  }
}

async function describeEndpoint(url: string): Promise<string> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    await response.body?.cancel();
    return `answered ${response.status} (${url})`;
  } catch (error) {
    const cause = error instanceof Error && error.cause ? `: ${errorText(error.cause)}` : "";
    return `no answer (${url}): ${errorText(error)}${cause}`;
  }
}

interface IosDiagnosticsRequest {
  readonly directory: string;
  /** Null when the capture failed before it had a simulator. */
  readonly udid: string | null;
  readonly bundleId: string;
  readonly processName: string;
  readonly displayArgs: ReadonlyArray<string>;
  readonly containerFiles: ReadonlyArray<string>;
  readonly endpoints: ReadonlyArray<{ readonly label: string; readonly url: string }>;
  readonly error: unknown;
}

/** Never rejects, so the caller can rethrow the capture's own error. */
export async function collectIosDiagnostics(request: IosDiagnosticsRequest): Promise<void> {
  const { bundleId, directory, udid } = request;
  await attempt("diagnostics directory", async () => {
    await NodeFSP.mkdir(directory, { recursive: true });
  });
  // The screenshot goes first, before anything else can change what is on screen.
  if (udid) {
    await saveIosScreenshot(
      udid,
      NodePath.join(directory, "screen-at-failure.png"),
      request.displayArgs,
    );
  }
  await Promise.all([
    attempt("state file", async () => {
      const [simulatorLines, endpointLines] = await Promise.all([
        udid
          ? Promise.all([
              describeProcess(udid, bundleId).then((state) => `app process: ${state}`),
              describeEmbeddedBundle(udid, bundleId).then((state) => `main.jsbundle: ${state}`),
              describeContainerFiles(udid, bundleId, request.containerFiles),
            ])
          : ["simulator: none, the capture failed before it had one"],
        Promise.all(
          request.endpoints.map(
            async ({ label, url }) => `${label}: ${await describeEndpoint(url)}`,
          ),
        ),
      ]);
      const lines = [
        `collected at: ${new Date().toISOString()}`,
        `error: ${errorText(request.error)}`,
        ...simulatorLines.flat(),
        ...endpointLines,
      ];
      await NodeFSP.writeFile(NodePath.join(directory, "state.txt"), `${lines.join("\n")}\n`);
    }),
    attempt("app log", async () => {
      if (!udid) return;
      const { output, problem } = await runBounded(
        "xcrun",
        [
          "simctl",
          "spawn",
          udid,
          "log",
          "show",
          "--last",
          LOG_WINDOW,
          "--info",
          "--debug",
          "--style",
          "compact",
          "--predicate",
          `process == "${request.processName}"`,
        ],
        LOG_TIMEOUT_MS,
      );
      await NodeFSP.writeFile(
        NodePath.join(directory, "app.log"),
        problem ? `${output}\n[log show: ${problem}]\n` : output,
      );
    }),
  ]);
  NodeProcess.stderr.write(`Diagnostics of the failed capture are in ${directory}/\n`);
}

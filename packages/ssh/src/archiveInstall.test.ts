// oxlint-disable effecttsgo/node-builtin-import -- Runs the generated host runner in a shell with fake host commands.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import * as NodeCryptoLayer from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpClient from "effect/http/HttpClient";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as ChildProcess from "effect/process/ChildProcess";

import { SshLaunchError } from "./errors.ts";
import * as SshTunnel from "./tunnel.ts";

const VERSION = "1.2.3";
const ARCHIVE_NAME = `libraos-next-${VERSION}-linux-x64.tar.gz`;
const MIRROR = "https://mirror-user:mirror-secret@mirror.example/t3";
const HOST_PATH = process.env.PATH ?? "";

/** A release archive whose t3 answers --version and prints the engine it was started with. */
function makeArchive(
  root: string,
  engine: boolean,
): { readonly path: string; readonly sha256: string } {
  const stem = NodePath.join(root, "stage", `libraos-next-${VERSION}-linux-x64`);
  NodeFS.mkdirSync(stem, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(stem, "t3"),
    `#!/bin/sh\nif [ "$1" = --version ]; then echo "t3 v${VERSION}"; else echo "engine=\${AGENTD_BIN:-none}"; fi\n`,
    { mode: 0o755 },
  );
  if (engine) {
    NodeFS.mkdirSync(NodePath.join(stem, "engine"));
    NodeFS.writeFileSync(NodePath.join(stem, "engine", "libraos-engine"), "#!/bin/sh\n", {
      mode: 0o755,
    });
  }
  const path = NodePath.join(root, ARCHIVE_NAME);
  NodeChildProcess.execFileSync("tar", [
    "-czf",
    path,
    "-C",
    NodePath.join(root, "stage"),
    `libraos-next-${VERSION}-linux-x64`,
  ]);
  const sha256 = NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(path)).digest("hex");
  return { path, sha256 };
}

interface Host {
  readonly root: string;
  readonly home: string;
  readonly served: string;
  readonly curlLog: string;
  readonly run: (
    options: SshTunnel.RemoteT3RunnerOptions,
    ...args: ReadonlyArray<string>
  ) => NodeChildProcess.SpawnSyncReturns<string>;
}

/** A Linux x64 host whose curl serves the files in `served` by name, or fails when `online` is false. */
function makeHost(online: boolean): Host {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-ssh-archive-"));
  const bin = NodePath.join(root, "bin");
  const home = NodePath.join(root, "home");
  const served = NodePath.join(root, "served");
  const curlLog = NodePath.join(root, "curl.log");
  for (const dir of [bin, home, served]) NodeFS.mkdirSync(dir);
  NodeFS.writeFileSync(
    NodePath.join(bin, "uname"),
    `#!/bin/sh\ncase "$1" in -s) echo Linux ;; -m) echo x86_64 ;; esac\n`,
    { mode: 0o755 },
  );
  NodeFS.writeFileSync(
    NodePath.join(bin, "curl"),
    online
      ? `#!/bin/sh\nurl=""; out=""\nwhile [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift ;; http*) url="$1" ;; esac; shift; done\necho "\${url##*/}" >> ${curlLog}\ncp "${served}/\${url##*/}" "$out"\n`
      : `#!/bin/sh\necho offline >> ${curlLog}\nexit 6\n`,
    { mode: 0o755 },
  );
  return {
    root,
    home,
    served,
    curlLog,
    run: (options, ...args) => {
      const runner = NodePath.join(root, "run-t3.sh");
      NodeFS.writeFileSync(runner, SshTunnel.buildRemoteT3RunnerScript(options));
      return NodeChildProcess.spawnSync("sh", [runner, ...args], {
        encoding: "utf8",
        env: { HOME: home, PATH: `${bin}:${HOST_PATH}` },
      });
    },
  };
}

const curlLog = (host: Host) =>
  NodeFS.existsSync(host.curlLog) ? NodeFS.readFileSync(host.curlLog, "utf8") : "";
const runtimeDir = (host: Host) => NodePath.join(host.home, ".t3/runtime/versions", VERSION);
const uploadPath = (host: Host) =>
  NodePath.join(host.home, ".t3/runtime/versions", `.upload-${ARCHIVE_NAME}`);

describe.skipIf(HostProcess.Platform.defaultValue() === "win32")("ssh host archive install", () => {
  it("downloads the pinned archive, checks it against the app's pin alone, and runs it with its engine", () => {
    const host = makeHost(true);
    try {
      const archive = makeArchive(host.root, true);
      NodeFS.copyFileSync(archive.path, NodePath.join(host.served, ARCHIVE_NAME));
      const options = {
        archiveVersion: VERSION,
        releaseBaseUrl: MIRROR,
        archiveSha256: { "linux-x64": archive.sha256.toUpperCase() },
      };
      const first = host.run(options, "serve");
      assert.equal(first.status, 0, first.stderr);
      assert.equal(first.stdout, `engine=${runtimeDir(host)}/engine/libraos-engine\n`);
      // The checksum file of the download's own source is never asked for.
      assert.equal(curlLog(host), `${ARCHIVE_NAME}\n`);

      // Present and matching: nothing is downloaded again.
      const second = host.run(options, "--version");
      assert.equal(second.status, 0, second.stderr);
      assert.equal(second.stdout, `t3 v${VERSION}\n`);
      assert.equal(curlLog(host), `${ARCHIVE_NAME}\n`);
    } finally {
      NodeFS.rmSync(host.root, { recursive: true, force: true });
    }
  });

  it("keeps the host's own AGENTD_BIN and sets none for an archive without an engine", () => {
    const host = makeHost(true);
    try {
      const archive = makeArchive(host.root, false);
      NodeFS.copyFileSync(archive.path, NodePath.join(host.served, ARCHIVE_NAME));
      const result = host.run(
        {
          archiveVersion: VERSION,
          releaseBaseUrl: MIRROR,
          archiveSha256: { "linux-x64": archive.sha256 },
        },
        "serve",
      );
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, "engine=none\n");
    } finally {
      NodeFS.rmSync(host.root, { recursive: true, force: true });
    }
  });

  it("does not unpack or run an archive whose hash is not the app's, though the source's checksum file agrees with it", () => {
    const host = makeHost(true);
    try {
      const archive = makeArchive(host.root, true);
      NodeFS.copyFileSync(archive.path, NodePath.join(host.served, ARCHIVE_NAME));
      // The source vouches for its own file; the app's pin is another archive's.
      NodeFS.writeFileSync(
        NodePath.join(host.served, "SHA256SUMS"),
        `${archive.sha256}  ${ARCHIVE_NAME}\n`,
      );
      const result = host.run(
        {
          archiveVersion: VERSION,
          releaseBaseUrl: MIRROR,
          archiveSha256: { "linux-x64": "0".repeat(64) },
        },
        "serve",
      );
      assert.notEqual(result.status, 0);
      assert.include(result.stderr, `Checksum mismatch for ${ARCHIVE_NAME}`);
      assert.include(result.stderr, "was not unpacked");
      assert.equal(result.stdout, "");
      assert.isFalse(NodeFS.existsSync(runtimeDir(host)));
      assert.notInclude(result.stderr, "mirror-secret");
      // A mismatch is final: the app is not asked to send the same archive.
      assert.notInclude(result.stderr, "t3-archive-needed");
    } finally {
      NodeFS.rmSync(host.root, { recursive: true, force: true });
    }
  });

  it("falls back to the source's checksum file only when the build pins nothing", () => {
    const host = makeHost(true);
    try {
      const archive = makeArchive(host.root, false);
      NodeFS.copyFileSync(archive.path, NodePath.join(host.served, ARCHIVE_NAME));
      NodeFS.writeFileSync(
        NodePath.join(host.served, "SHA256SUMS"),
        `${archive.sha256}  ${ARCHIVE_NAME}\n`,
      );
      // A pin that is not a whole SHA-256 pins nothing.
      const result = host.run(
        { archiveVersion: VERSION, releaseBaseUrl: MIRROR, archiveSha256: { "linux-x64": "abc" } },
        "--version",
      );
      assert.equal(result.status, 0, result.stderr);
      assert.equal(curlLog(host), `SHA256SUMS\n${ARCHIVE_NAME}\n`);
    } finally {
      NodeFS.rmSync(host.root, { recursive: true, force: true });
    }
  });

  it("says so, and asks for nothing, when the build has no release source", () => {
    const host = makeHost(true);
    try {
      const result = host.run(
        {
          archiveVersion: VERSION,
          releaseBaseUrl: null,
          archiveSha256: { "linux-x64": "1".repeat(64) },
        },
        "--version",
      );
      assert.notEqual(result.status, 0);
      assert.include(result.stderr, "This build has no LibraOS Next release source");
      assert.notInclude(result.stderr, "t3-archive-needed");
      assert.equal(curlLog(host), "");
    } finally {
      NodeFS.rmSync(host.root, { recursive: true, force: true });
    }
  });

  it("asks the app for the archive when the host cannot download it, then installs what was sent only if it matches the pin", () => {
    const host = makeHost(false);
    try {
      const archive = makeArchive(host.root, true);
      const options = {
        archiveVersion: VERSION,
        releaseBaseUrl: MIRROR,
        archiveSha256: { "linux-x64": archive.sha256 },
      };
      const offline = host.run(options, "serve");
      assert.notEqual(offline.status, 0);
      assert.match(offline.stderr, /^t3-archive-needed: linux-x64$/mu);
      assert.notInclude(offline.stderr, "mirror-secret");
      assert.equal(SshTunnel.archiveNeededByHost(offline.stderr, options), "linux-x64");

      // What arrived is not the pinned archive: refused, removed, and not asked for again.
      NodeFS.writeFileSync(uploadPath(host), "not the archive");
      const wrong = host.run(options, "serve");
      assert.notEqual(wrong.status, 0);
      assert.include(wrong.stderr, "was not unpacked");
      assert.notInclude(wrong.stderr, "t3-archive-needed");
      assert.isFalse(NodeFS.existsSync(uploadPath(host)));
      assert.isFalse(NodeFS.existsSync(runtimeDir(host)));

      NodeFS.copyFileSync(archive.path, uploadPath(host));
      const sent = host.run(options, "serve");
      assert.equal(sent.status, 0, sent.stderr);
      assert.equal(sent.stdout, `engine=${runtimeDir(host)}/engine/libraos-engine\n`);
      assert.isFalse(NodeFS.existsSync(uploadPath(host)));
    } finally {
      NodeFS.rmSync(host.root, { recursive: true, force: true });
    }
  });

  it("ignores a file left where an upload goes when the build pins nothing", () => {
    const host = makeHost(false);
    try {
      const archive = makeArchive(host.root, true);
      NodeFS.mkdirSync(NodePath.dirname(uploadPath(host)), { recursive: true });
      NodeFS.copyFileSync(archive.path, uploadPath(host));
      const result = host.run({ archiveVersion: VERSION, releaseBaseUrl: MIRROR }, "serve");
      assert.notEqual(result.status, 0);
      assert.notInclude(result.stderr, "t3-archive-needed");
      assert.isFalse(NodeFS.existsSync(uploadPath(host)));
      assert.isFalse(NodeFS.existsSync(runtimeDir(host)));
    } finally {
      NodeFS.rmSync(host.root, { recursive: true, force: true });
    }
  });

  it("takes from the host's answer only a platform this build pins", () => {
    const pinned = {
      archiveVersion: VERSION,
      releaseBaseUrl: MIRROR,
      archiveSha256: { "linux-x64": "a".repeat(64) },
    };
    assert.equal(
      SshTunnel.archiveNeededByHost("t3-archive-needed: linux-x64\n", pinned),
      "linux-x64",
    );
    for (const stderr of [
      "t3-archive-needed: linux-arm64\n",
      "t3-archive-needed: win32-x64\n",
      "t3-archive-needed: linux-x64 https://evil.example/t3.tar.gz\n",
      "t3-archive-needed: ../../etc/passwd\n",
      "note t3-archive-needed: linux-x64\n",
      "",
    ]) {
      assert.isNull(SshTunnel.archiveNeededByHost(stderr, pinned), stderr);
    }
    assert.isNull(
      SshTunnel.archiveNeededByHost("t3-archive-needed: linux-x64\n", {
        ...pinned,
        releaseBaseUrl: null,
      }),
    );
    assert.isNull(
      SshTunnel.archiveNeededByHost("t3-archive-needed: linux-x64\n", {
        nodeScriptPath: "/x/t3.mjs",
      }),
    );
  });
});

const TARGET = {
  alias: "devbox",
  hostname: "devbox.example.com",
  username: "ann",
  port: 22,
} as const;

const processHandle = (exit: number, stdout: string, stderr: string) =>
  ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(123),
    stdout: Stream.make(new TextEncoder().encode(stdout)),
    stderr: Stream.make(new TextEncoder().encode(stderr)),
    all: Stream.empty,
    exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(exit)),
    exitStatus: Effect.succeed({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(exit) }),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    stdin: Sink.drain,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void),
  });

interface SshCall {
  readonly args: string;
  readonly stdin: Uint8Array;
}

interface HttpCall {
  readonly url: string;
  readonly authorization: string | undefined;
}

const ASSET_HOST_URL = "https://assets.example/archive?signature=1";

/**
 * An SSH whose first launch asks for the archive; later launches succeed. With `redirect`, the
 * mirror answers 302 to another host, as GitHub's release downloads do.
 */
function uploadRig(served: Uint8Array | null, options?: { readonly redirect?: boolean }) {
  const calls: Array<SshCall> = [];
  const requests: Array<HttpCall> = [];
  let launches = 0;
  const spawner = ChildProcessSpawner.make((command: ChildProcess.Command) =>
    Effect.gen(function* () {
      if (command._tag !== "StandardCommand") return processHandle(0, "", "");
      const args = command.args.map(String).join(" ");
      const stdinOption = command.options.stdin;
      const stdin =
        typeof stdinOption === "object" &&
        "stream" in stdinOption &&
        Stream.isStream(stdinOption.stream)
          ? yield* stdinOption.stream.pipe(
              Stream.runFold(
                () => new Uint8Array(0),
                (all, chunk: Uint8Array) => {
                  const next = new Uint8Array(all.length + chunk.length);
                  next.set(all);
                  next.set(chunk, all.length);
                  return next;
                },
              ),
            )
          : new Uint8Array(0);
      calls.push({ args, stdin });
      if (args.includes(".upload-")) return processHandle(0, "", "");
      launches += 1;
      return launches === 1
        ? processHandle(1, "", "Could not download LibraOS Next\nt3-archive-needed: linux-x64\n")
        : processHandle(0, '{"remotePort":3774}\n', "");
    }),
  );
  const httpClient = HttpClient.make((request) => {
    requests.push({ url: request.url, authorization: request.headers["authorization"] });
    const response =
      options?.redirect === true && request.url !== ASSET_HOST_URL
        ? new Response("", { status: 302, headers: { location: ASSET_HOST_URL } })
        : served === null
          ? new Response("", { status: 404 })
          : new Response(new Blob([new Uint8Array(served)]), { status: 200 });
    return Effect.succeed(HttpClientResponse.fromWeb(request, response));
  });
  const layer = Layer.mergeAll(
    NodeServices.layer,
    NodeCryptoLayer.layer,
    Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
    Layer.succeed(HttpClient.HttpClient, httpClient),
  );
  return { calls, requests, layer };
}

describe("ssh host archive upload", () => {
  const bytes = new TextEncoder().encode("the archive this build pins");
  const sha256 = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
  const runner = {
    archiveVersion: VERSION,
    releaseBaseUrl: MIRROR,
    archiveSha256: { "linux-x64": sha256 },
  };

  it.effect(
    "downloads the pinned archive itself, sends it over SSH with a fixed command, and launches again",
    () => {
      const rig = uploadRig(bytes);
      return Effect.gen(function* () {
        const result = yield* SshTunnel.launchOrReuseRemoteServer(TARGET, undefined, runner);
        assert.equal(result.remotePort, 3774);
        // The URL is the app's own: its base, its version, its file name. The mirror's
        // credentials go as Basic auth, as curl sends them, and not in the URL.
        assert.deepEqual(rig.requests, [
          {
            url: `https://mirror.example/t3/v${VERSION}/${ARCHIVE_NAME}`,
            authorization: `Basic ${Buffer.from("mirror-user:mirror-secret").toString("base64")}`,
          },
        ]);
        assert.equal(rig.calls.length, 3);
        const upload = rig.calls[1]!;
        assert.include(upload.args, `.upload-${ARCHIVE_NAME}`);
        assert.notInclude(upload.args, "mirror");
        assert.deepEqual(Array.from(upload.stdin), Array.from(bytes));
      }).pipe(Effect.provide(rig.layer));
    },
  );

  it.effect(
    "follows the source's redirect to another host, without the mirror's credentials",
    () => {
      const rig = uploadRig(bytes, { redirect: true });
      return Effect.gen(function* () {
        const result = yield* SshTunnel.launchOrReuseRemoteServer(TARGET, undefined, runner);
        assert.equal(result.remotePort, 3774);
        assert.equal(rig.requests.length, 2);
        assert.deepEqual(rig.requests[1], { url: ASSET_HOST_URL, authorization: undefined });
        assert.deepEqual(Array.from(rig.calls[1]!.stdin), Array.from(bytes));
      }).pipe(Effect.provide(rig.layer));
    },
  );

  it("sends a source without credentials as it is", () => {
    const url = "https://github.com/libraos/next/releases/download/v1.2.3/a.tar.gz?x=1";
    const request = SshTunnel.archiveDownloadRequest(url);
    assert.equal(request.url, url);
    assert.isUndefined(request.headers["authorization"]);
    const encoded = SshTunnel.archiveDownloadRequest("https://us%40r:p%3Ass@m.example/t3");
    assert.equal(encoded.url, "https://m.example/t3");
    assert.equal(
      encoded.headers["authorization"],
      `Basic ${Buffer.from("us@r:p:ss").toString("base64")}`,
    );
  });

  it.effect("sends nothing when what it downloaded is not the archive it was built with", () => {
    const rig = uploadRig(new TextEncoder().encode("something else"));
    return Effect.gen(function* () {
      const error = yield* SshTunnel.launchOrReuseRemoteServer(TARGET, undefined, runner).pipe(
        Effect.flip,
      );
      assert.instanceOf(error, SshLaunchError);
      assert.include(error.message, "nothing was sent");
      assert.notInclude(error.message, "mirror-secret");
      assert.equal(rig.calls.length, 1);
    }).pipe(Effect.provide(rig.layer));
  });

  it.effect("keeps the mirror's credentials out of the error when its own download fails", () => {
    const rig = uploadRig(null);
    return Effect.gen(function* () {
      const error = yield* SshTunnel.launchOrReuseRemoteServer(TARGET, undefined, runner).pipe(
        Effect.flip,
      );
      assert.instanceOf(error, SshLaunchError);
      assert.include(error.message, "could not download it either");
      assert.notInclude(JSON.stringify(error), "mirror-secret");
      assert.equal(rig.calls.length, 1);
    }).pipe(Effect.provide(rig.layer));
  });

  it.effect("asks for the archive once: a host that asks again gets its error back", () => {
    const rig = uploadRig(bytes);
    return Effect.gen(function* () {
      // No pin for the platform the host names: the host's own error stands.
      const error = yield* SshTunnel.launchOrReuseRemoteServer(TARGET, undefined, {
        ...runner,
        archiveSha256: { "linux-arm64": sha256 },
      }).pipe(Effect.flip);
      assert.notInstanceOf(error, SshLaunchError);
      assert.equal(rig.requests.length, 0);
      assert.equal(rig.calls.length, 1);
    }).pipe(Effect.provide(rig.layer));
  });
});

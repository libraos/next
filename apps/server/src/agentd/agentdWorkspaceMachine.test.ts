// oxlint-disable effecttsgo/node-builtin-import -- the script for the workers' key runs in a real shell, over a temporary home.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";

import {
  execFailureOf,
  workersKeyHeldCommand,
  workersKeyHeldOf,
  workspaceServerRelease,
} from "./agentdWorkspaceMachine.ts";

const SUMS = [
  `${"b".repeat(64)}  libraos-next-0.7.2-linux-x64.tar.gz`,
  `${"c".repeat(64)}  libraos-next-0.7.1-linux-arm64.tar.gz`,
].join("\n");

describe("workspaceServerRelease", () => {
  it("pins this version's archives from the build, and takes a mirror from the environment", () => {
    const build = {
      releaseBaseUrl: "https://github.com/libraos/next/releases/download",
      sha256Sums: SUMS,
    };
    expect(workspaceServerRelease("0.7.2", {}, build)).toEqual({
      archiveVersion: "0.7.2",
      releaseBaseUrl: "https://github.com/libraos/next/releases/download",
      archiveSha256: { "linux-x64": "b".repeat(64) },
    });
    expect(
      workspaceServerRelease("0.7.2", { T3CODE_RELEASE_BASE_URL: "https://mirror.test" }, build)
        .releaseBaseUrl,
    ).toBe("https://mirror.test");
  });

  it("names no source when neither the build nor the environment does", () => {
    expect(workspaceServerRelease("0.7.2", {}, { releaseBaseUrl: "", sha256Sums: "" })).toEqual({
      archiveVersion: "0.7.2",
      archiveSha256: {},
    });
  });
});

describe("execFailureOf", () => {
  const failed = (stderr: string, code: number | null = 1) => ({ stdout: "", stderr, code });

  it("says what to do for each way the server can fail to start inside", () => {
    expect(execFailureOf("dev", "launch", failed("", null)).message).toContain("Connect again");
    expect(execFailureOf("dev", "launch", failed('unknown command "exec"')).code).toBe(
      "engine_older",
    );
    expect(
      execFailureOf(
        "dev",
        "launch",
        failed(
          "Could not download LibraOS Next 0.7.2 from https://x.test.\nt3-archive-needed: linux-x64",
        ),
      ).message,
    ).toBe(
      "Workspace dev couldn’t download the LibraOS Next server. Check that the workspace can reach the internet, then connect again.",
    );
    expect(
      execFailureOf(
        "dev",
        "launch",
        failed("This build has no LibraOS Next release source, so it cannot"),
      ).message,
    ).toContain("T3CODE_RELEASE_BASE_URL");
    expect(
      execFailureOf(
        "dev",
        "launch",
        failed('workspace exec: workspace "dev" is unknown on this Engine root'),
      ).code,
    ).toBe("not_found");
    const unreachable = execFailureOf(
      "dev",
      "launch",
      failed(
        "workspace exec: the SSH connection to workspace dev failed (timeout); nothing was sent",
      ),
    );
    expect(unreachable.code).toBe("unreachable");
    expect(unreachable.message).toContain("stop and wake the workspace");
  });

  it("keeps workspace output out of errors", () => {
    expect(
      execFailureOf("dev", "launch", failed("Remote LibraOS Next server did not become ready.")),
    ).toEqual({
      code: "failed",
      message:
        "The LibraOS Next server in workspace dev didn’t start. Connect again; if it fails again, read ~/.t3/ssh-launch/libraos-workspace-dev/server.log in the workspace’s Terminal.",
    });
    const stop = execFailureOf("dev", "stop", failed("workspace exec: remote diagnostic"));
    expect(stop.code).toBe("unreachable");
    expect(stop.message).not.toContain("remote diagnostic");
  });
});

describe("workersKeyHeldCommand", () => {
  it("says none only for a home it could look in (core#2143)", () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "workers-key-"));
    try {
      const file = NodePath.join(root, "a-file");
      NodeFS.writeFileSync(file, "");
      const held = (home: string | undefined) => {
        const ran = NodeChildProcess.spawnSync("sh", ["-s"], {
          input: workersKeyHeldCommand("dev", ["lk_abcdef"]).stdin,
          env: { ...process.env, HOME: home },
          encoding: "utf8",
        });
        return workersKeyHeldOf({ stdout: ran.stdout, stderr: ran.stderr, code: ran.status });
      };
      for (const home of [undefined, "", file, NodePath.join(root, "missing")])
        expect(held(home)).toBe("unknown");
      expect(held(root)).toBe("none");
      const folder = NodePath.join(root, ".config", "libraos");
      NodeFS.mkdirSync(folder, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(folder, "model-key"), "lk_abcdef-given");
      expect(held(root)).toBe("given");
      NodeFS.writeFileSync(NodePath.join(folder, "model-key"), "lk_person-own-key");
      expect(held(root)).toBe("other");
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });
});

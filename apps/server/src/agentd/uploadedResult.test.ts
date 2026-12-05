import { describe, expect, it } from "@effect/vitest";

import { failedPaths, patchPaths, uploadedResult } from "./uploadedResult.ts";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

describe("uploadedResult", () => {
  it("reads where Engine says the branch comes back and the upload's commit", () => {
    expect(
      uploadedResult({
        id: "hof-aabbcc",
        state: "done",
        result_location: "checkout",
        body: { upload_head: COMMIT },
      }),
    ).toEqual({ resultLocation: "checkout", uploadedCommit: COMMIT });
    expect(uploadedResult({ id: "hof-aabbcc", state: "done", result_location: "origin" })).toEqual({
      resultLocation: "origin",
    });
  });

  it("takes a recorded upload as a result in the checkout when Engine names no location", () => {
    expect(
      uploadedResult({ id: "hof-aabbcc", state: "done", body: { upload_head: COMMIT } }),
    ).toEqual({ resultLocation: "checkout", uploadedCommit: COMMIT });
  });

  it("ignores anything that is not a commit id or a known location", () => {
    expect(
      uploadedResult({
        id: "hof-aabbcc",
        state: "done",
        result_location: "elsewhere",
        body: { upload_head: "--output=/tmp/x" },
      }),
    ).toEqual({});
    expect(uploadedResult({ id: "hof-aabbcc", state: "done" })).toEqual({});
  });
});

describe("failedPaths", () => {
  it("names the files git apply could not apply, not the new files it added", () => {
    const stderr = [
      "Applied patch to 'a.txt' cleanly.",
      "error: c.txt: does not match index",
      "error: cannot read the current contents of 'c.txt'",
      "error: c.txt: patch does not apply",
      "error: d.txt: does not exist in index",
      "Falling back to direct application...",
      "error: patch failed: e.txt:1",
      "error: e.txt: patch does not apply",
      "error: f.txt: does not exist in index",
      "error: cannot read the current contents of 'f.txt'",
      "Falling back to direct application...",
      "error: config.local: already exists in working directory",
      "error: unable to write file 'locked/new.txt' mode 100644: Permission denied",
    ].join("\n");
    expect(failedPaths(stderr, ["f.txt"])).toEqual([
      "c.txt",
      "d.txt",
      "e.txt",
      "config.local",
      "locked/new.txt",
    ]);
  });
});

describe("patchPaths", () => {
  it("splits a patch's paths into those it adds and those already here", () => {
    expect(patchPaths("M\0app.txt\0A\0cache\0D\0cache/tracked.txt\0T\0link\0")).toEqual({
      added: ["cache"],
      deleted: new Set(["cache/tracked.txt"]),
      existing: ["app.txt", "cache/tracked.txt", "link"],
    });
    expect(patchPaths("")).toEqual({ added: [], deleted: new Set(), existing: [] });
  });
});

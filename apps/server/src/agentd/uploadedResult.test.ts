import { describe, expect, it } from "@effect/vitest";

import { failedPaths, patchChanges, uploadedResult } from "./uploadedResult.ts";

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
    ].join("\n");
    expect(failedPaths(stderr, ["f.txt"])).toEqual(["c.txt", "d.txt", "e.txt", "config.local"]);
  });
});

describe("patchChanges", () => {
  it("reads each path's mode and blob before and after, and which are submodules", () => {
    const [one, two, three, none] = ["1", "2", "3", "0"].map((digit) => digit.repeat(40));
    const raw = [
      `:100644 100755 ${one} ${two} M`,
      "app.txt",
      `:000000 100644 ${none} ${three} A`,
      "cache",
      `:100644 000000 ${one} ${none} D`,
      "cache/tracked.txt",
      `:160000 160000 ${one} ${two} M`,
      "vendor/lib",
      "",
    ].join("\0");
    expect(patchChanges(raw)).toEqual(
      [
        { path: "app.txt", mode: "100644", modeAfter: "100755", before: one, after: two },
        { path: "cache", mode: "000000", modeAfter: "100644", before: null, after: three },
        {
          path: "cache/tracked.txt",
          mode: "100644",
          modeAfter: "000000",
          before: one,
          after: null,
        },
        { path: "vendor/lib", mode: "160000", modeAfter: "160000", before: one, after: two },
      ].map((change, index) => ({ ...change, submodule: index === 3 })),
    );
    expect(patchChanges("")).toEqual([]);
  });
});

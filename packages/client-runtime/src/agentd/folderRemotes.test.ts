import { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { RepositoryIdentity } from "@t3tools/contracts/environment";
import { expect, it } from "vite-plus/test";

import { foldersWithoutRemote, withoutGoneFolders } from "./folderRemotes.ts";

const REMOTE: RepositoryIdentity = {
  canonicalKey: "github.com/example/repo",
  locator: {
    source: "git-remote",
    remoteName: "origin",
    remoteUrl: "https://github.com/example/repo.git",
  },
};
const at = (id: string, workspaceRoot: string, repositoryIdentity: RepositoryIdentity | null) => ({
  id: ProjectId.make(id),
  workspaceRoot,
  repositoryIdentity,
});
const looked = (...projects: ReadonlyArray<ReturnType<typeof at>>) =>
  foldersWithoutRemote(undefined, {
    snapshot: { projects: projects as never },
    resolvedRepositoryIdentityRoots: projects.map((project) => project.workspaceRoot),
  });

it("forgets that a folder has no remote with the project it was found for", () => {
  const documents = at("documents", "/offers", null);
  const other = at("other", "/other", null);
  const known = looked(documents, other);
  expect([...known]).toEqual([
    ["documents", "/offers"],
    ["other", "/other"],
  ]);

  const before = [documents, other];
  for (const after of [
    // Removed, and a clone added at the same path as a new project.
    [other, at("clone", "/offers", null)],
    [other, at("documents", "/moved", null)],
    [other, at("documents", "/offers", REMOTE)],
  ])
    expect([...withoutGoneFolders(known, before, after)]).toEqual([["other", "/other"]]);

  // Renamed: the same map, so nothing that reads it draws again.
  expect(withoutGoneFolders(known, before, [{ ...documents }, other])).toBe(known);
  // Its server looked before the project itself arrived.
  expect(withoutGoneFolders(known, [other], [other])).toBe(known);
});

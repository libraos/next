import type { OrchestrationV2ShellSnapshot } from "@t3tools/contracts";

const NONE: ReadonlySet<string> = new Set();

/**
 * The folders whose server looked for a Git remote and found none (core#2183). A project without a
 * `repositoryIdentity` doesn't say so: it has none either until the server has looked, which only
 * `resolvedRepositoryIdentityRoots` tells. The same set while nothing is new.
 */
export function foldersWithoutRemote(
  known: ReadonlySet<string> = NONE,
  item: {
    readonly snapshot: Pick<OrchestrationV2ShellSnapshot, "projects">;
    readonly resolvedRepositoryIdentityRoots?: ReadonlyArray<string>;
  },
): ReadonlySet<string> {
  const looked = new Set(item.resolvedRepositoryIdentityRoots);
  const found = item.snapshot.projects.filter(
    ({ repositoryIdentity, workspaceRoot }) =>
      repositoryIdentity == null && looked.has(workspaceRoot) && !known.has(workspaceRoot),
  );
  return found.length === 0
    ? known
    : new Set([...known, ...found.map(({ workspaceRoot }) => workspaceRoot)]);
}

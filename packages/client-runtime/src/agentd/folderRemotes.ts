import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type { OrchestrationV2ShellSnapshot } from "@t3tools/contracts/orchestrationV2";

/**
 * The projects whose server looked for a Git remote and found none, with the folder it looked in
 * (core#2183). A project without a `repositoryIdentity` doesn't say so: it has none either until the
 * server has looked. Another project at the same path is looked at anew.
 */
export type FoldersWithoutRemote = ReadonlyMap<ProjectId, string>;

const NONE: FoldersWithoutRemote = new Map();

type Project = Pick<OrchestrationProjectShell, "id" | "workspaceRoot" | "repositoryIdentity">;

/** Those known and what `item` adds; the same map while nothing is new. */
export function foldersWithoutRemote(
  known: FoldersWithoutRemote = NONE,
  item: {
    readonly snapshot: Pick<OrchestrationV2ShellSnapshot, "projects">;
    readonly resolvedRepositoryIdentityRoots?: ReadonlyArray<string>;
  },
): FoldersWithoutRemote {
  const looked = new Set(item.resolvedRepositoryIdentityRoots);
  const found = item.snapshot.projects.filter(
    ({ id, repositoryIdentity, workspaceRoot }) =>
      repositoryIdentity == null && looked.has(workspaceRoot) && known.get(id) !== workspaceRoot,
  );
  return found.length === 0
    ? known
    : new Map([...known, ...found.map(({ id, workspaceRoot }) => [id, workspaceRoot] as const)]);
}

/**
 * Without the projects that were removed, moved to another folder or gained a remote from `before`
 * to `after`. One that is in neither stays: its server can look before the project arrives here.
 */
export function withoutGoneFolders(
  known: FoldersWithoutRemote = NONE,
  before: ReadonlyArray<Project> = [],
  after: ReadonlyArray<Project> = [],
): FoldersWithoutRemote {
  if (known.size === 0 || before === after) return known;
  const gone = new Set(before.map(({ id }) => id));
  for (const { id, repositoryIdentity, workspaceRoot } of after)
    if (repositoryIdentity == null && known.get(id) === workspaceRoot) gone.delete(id);
  const kept = [...known].filter(([id]) => !gone.has(id));
  return kept.length === known.size ? known : new Map(kept);
}

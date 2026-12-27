import type { AgentdFolderSync } from "@t3tools/contracts/agentdFolderSync";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { agentdEnvironment } from "../../lib/agentdEnvironment";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { foldersByCopy, folderOfProject } from "./folderSync.logic";

// The folders that aren't in Git and have a copy in the person's workspace (core#2185). This
// computer's server keeps their state; an app on another computer has none of it, and shows the
// chats there without it. Apart from `folderSync`, as the projects' own atoms read these.

const NONE: ReadonlyArray<AgentdFolderSync> = [];

/** Null until this computer's server has said. */
export const foldersAtom = Atom.make((get): ReadonlyArray<AgentdFolderSync> | null => {
  const engine = get(primaryEnvironmentIdAtom);
  if (engine === null) return NONE;
  const folders = get(agentdEnvironment.folderSync({ environmentId: engine, input: {} }));
  // A server from before folder copies has none.
  return AsyncResult.isInitial(folders) ? null : AsyncResult.getOrElse(folders, () => NONE);
}).pipe(Atom.withLabel("agentd-folder-sync"));

const byCopyAtom = Atom.make((get) => foldersByCopy(get(foldersAtom) ?? NONE)).pipe(
  Atom.withLabel("agentd-folder-sync-by-copy"),
);

const sameCopies = (
  a: ReadonlyMap<string, ScopedProjectRef>,
  b: ReadonlyMap<string, ScopedProjectRef>,
) =>
  a.size === b.size &&
  [...a].every(([copy, folder]) => {
    const other = b.get(copy);
    return other?.environmentId === folder.environmentId && other.projectId === folder.projectId;
  });

/** The folder's project of each copy, by `projectKey`: every view shows the two as one project. */
export const folderCopiesAtom = Atom.make((get): ReadonlyMap<string, ScopedProjectRef> => {
  const environmentId = get(primaryEnvironmentIdAtom);
  if (environmentId === null) return new Map();
  return new Map(
    [...get(byCopyAtom)].map(([copy, { projectId }]) => [copy, { environmentId, projectId }]),
  );
}).pipe(
  // The state changes with every file moved, and each view of the projects hangs on this.
  Atom.withEquality(sameCopies),
  Atom.withLabel("agentd-folder-copies"),
);

/** The folder on this computer that a project in a workspace is the copy of, by `projectKey`. */
export const folderOfCopyAtom = Atom.family((key: string) =>
  Atom.make((get) => get(byCopyAtom).get(key) ?? null).pipe(
    Atom.withLabel(`agentd-folder-of-copy:${key}`),
  ),
);

/** The state of a project's own folder on this computer; null when it has no copy. */
export const folderHereAtom = Atom.family((key: string) => {
  const [environmentId, projectId] = key.split("\u0000");
  return Atom.make((get) =>
    get(primaryEnvironmentIdAtom) === environmentId
      ? folderOfProject(get(foldersAtom) ?? NONE, projectId as ScopedProjectRef["projectId"])
      : null,
  ).pipe(Atom.withLabel(`agentd-folder-here:${key}`));
});

export const noFolderAtom = Atom.make<AgentdFolderSync | null>(null).pipe(
  Atom.withLabel("agentd-folder:none"),
);

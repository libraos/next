import type { ConnectionCatalogEntry } from "@t3tools/client-runtime/connection";
import type { EnvironmentCatalogState } from "@t3tools/client-runtime/state/connections";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import {
  CLOUD_WORKSPACE_NAME,
  type CloudWorkspaces,
  cloudWorkspaceName,
  isThere,
} from "./cloudRun.logic";

type Marks = Readonly<Record<string, string>>;

/** The marks with `workspace` at `environmentId` alone: a workspace is one machine here. */
export function withMark(marks: Marks, environmentId: string, workspace: string): Marks {
  if (marks[environmentId] === workspace) return marks;
  return { ...withoutMark(marks, workspace), [environmentId]: workspace };
}

export function withoutMark(marks: Marks, workspace: string): Marks {
  return Object.values(marks).includes(workspace)
    ? Object.fromEntries(Object.entries(marks).filter(([, name]) => name !== workspace))
    : marks;
}

export interface CloudMachine {
  readonly workspace: string;
  /** The one Run on → Cloud uses, shown as "Cloud"; any other shows its workspace's name. */
  readonly cloud: boolean;
  /** Engine hasn't said where new workspaces open: `cloud` only names the one used before. */
  readonly guessed?: true;
}

/**
 * The saved environments that are Cloud workspaces. Cloud is the one Run on last used, else the
 * only one, else the one named `cloud`, as Run on picks its workspace: among those where new ones
 * open now (core#2145), or among all of them while Engine hasn't said (`there` null).
 */
export function cloudMachinesOf(
  marks: Readonly<Record<string, string>>,
  lastUsed: ReadonlySet<string>,
  saved: (environmentId: EnvironmentId) => boolean,
  there: CloudWorkspaces | null = null,
  /** The workspaces of another account (core#2181): never Cloud, also while Engine hasn't said. */
  others: ReadonlySet<string> = new Set(),
): ReadonlyMap<EnvironmentId, CloudMachine> {
  const here = Object.entries(marks)
    .map(([id, workspace]) => [EnvironmentId.make(id), workspace] as const)
    .filter(([id]) => saved(id));
  const at = here.filter(
    ([, workspace]) => !others.has(workspace) && (there === null || isThere(there, workspace)),
  );
  const named = there === null ? CLOUD_WORKSPACE_NAME : cloudWorkspaceName(there);
  const cloud =
    at.find(([, workspace]) => lastUsed.has(workspace)) ??
    (at.length === 1 ? at[0] : undefined) ??
    at.find(([, workspace]) => workspace === named);
  return new Map(
    here.map(([id, workspace]) => [
      id,
      {
        workspace,
        cloud: id === cloud?.[0],
        ...(there === null ? { guessed: true as const } : {}),
      },
    ]),
  );
}

export function sameMachines(
  left: ReadonlyMap<EnvironmentId, CloudMachine>,
  right: ReadonlyMap<EnvironmentId, CloudMachine>,
): boolean {
  if (left.size !== right.size) return false;
  for (const [id, machine] of left) {
    const other = right.get(id);
    if (
      other?.workspace !== machine.workspace ||
      other.cloud !== machine.cloud ||
      other.guessed !== machine.guessed
    )
      return false;
  }
  return true;
}

const relabelled = new WeakMap<
  ConnectionCatalogEntry,
  { readonly label: string; readonly entry: ConnectionCatalogEntry }
>();

function withLabel(entry: ConnectionCatalogEntry, label: string): ConnectionCatalogEntry {
  if (entry.target.label === label) return entry;
  const cached = relabelled.get(entry);
  if (cached?.label === label) return cached.entry;
  // The target's own class, so code that tells routes apart by it still can.
  const target = Object.assign(
    Object.create(Object.getPrototypeOf(entry.target) as object) as typeof entry.target,
    entry.target,
    { label },
  );
  const next = { ...entry, target };
  relabelled.set(entry, { label, entry: next });
  return next;
}

/**
 * The catalog as the app names it: a Cloud workspace's environment by `cloudLabel` or its
 * workspace's name, not the sandbox hostname its server reports. Unchanged entries stay the same
 * objects, so nothing downstream renders again for them.
 */
export function withCloudLabels(
  catalog: EnvironmentCatalogState,
  machines: ReadonlyMap<EnvironmentId, CloudMachine>,
  cloudLabel: string,
): EnvironmentCatalogState {
  let entries: Map<EnvironmentId, ConnectionCatalogEntry> | null = null;
  for (const [environmentId, machine] of machines) {
    const entry = catalog.entries.get(environmentId);
    if (entry === undefined) continue;
    const next = withLabel(entry, machine.cloud ? cloudLabel : machine.workspace);
    if (next === entry) continue;
    entries ??= new Map(catalog.entries);
    entries.set(environmentId, next);
  }
  return entries === null ? catalog : { ...catalog, entries };
}

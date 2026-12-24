import { type AgentdWorkspace, EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg } from "gt-react";

import { environmentCatalog } from "~/connection/catalog";
import { m, onMessagesChange } from "~/i18n/messages";
import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "../../hooks/useLocalStorage";
import { agentdEnvironment } from "../../lib/agentdEnvironment";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import {
  cloudMachinesOf,
  sameMachines,
  withCloudLabels,
  withMark,
  withoutMark,
} from "./cloudMachines.logic";
import {
  CLOUD_ACCOUNTS_KEY,
  CloudAccounts,
  type CloudWorkspaces,
  lastUsedThere,
  standingOf,
  workspacePlace,
} from "./cloudRun.logic";

/**
 * The environment each LibraOS Cloud workspace was connected as here, by environment id, written
 * when Engine says which one it is (a connect, or a status read), never guessed from its hostname.
 */
const CloudMachineMarks = Schema.Record(Schema.String, Schema.String);
type CloudMachineMarks = typeof CloudMachineMarks.Type;
const CLOUD_MACHINES_KEY = "libraos:cloud-machines:v1";
const NO_MARKS: CloudMachineMarks = {};

/** The workspace is the server at `environmentId`; an earlier environment of it goes. */
export function markCloudMachine(environmentId: string, workspace: string) {
  writeLocalStorageValue(
    CLOUD_MACHINES_KEY,
    (marks) => withMark(marks, environmentId, workspace),
    NO_MARKS,
    CloudMachineMarks,
  );
}

/** The workspace is no machine here any more (disconnected, or Engine holds no registration). */
export function forgetCloudMachine(workspace: string) {
  writeLocalStorageValue(
    CLOUD_MACHINES_KEY,
    (marks) => withoutMark(marks, workspace),
    NO_MARKS,
    CloudMachineMarks,
  );
}

/** Engine's status of a workspace: the environment it is while this computer holds it. */
export function noteCloudMachine(status: {
  readonly name: string;
  readonly environmentId: string | null;
  readonly disconnecting?: string;
}) {
  if (status.environmentId !== null && status.disconnecting === undefined)
    markCloudMachine(status.environmentId, status.name);
  else if (status.environmentId === null) forgetCloudMachine(status.name);
}

function storedAtom<T, E>(key: string, initial: T, schema: Schema.Codec<T, E>) {
  return Atom.make((get) => {
    if (typeof window !== "undefined")
      get.addFinalizer(subscribeLocalStorageKey(key, () => get.refreshSelf()));
    return readLocalStorageValue(key, initial, schema);
  }).pipe(Atom.withLabel(`agentd-stored:${key}`));
}

const marksAtom = storedAtom(CLOUD_MACHINES_KEY, NO_MARKS, CloudMachineMarks);
export const cloudAccountsAtom = storedAtom(CLOUD_ACCOUNTS_KEY, {}, CloudAccounts);

// Its own mount of each query: held while the app runs, it would otherwise keep a menu or page
// that opens later from reading Engine again.
const MOUNT = "cloud-machines";

/** Engine's workspaces as it last listed them; null while it hasn't. */
const listedWorkspacesAtom = Atom.make((get): ReadonlyArray<AgentdWorkspace> | null => {
  const engine = get(primaryEnvironmentIdAtom);
  if (engine === null) return null;
  const listed = AsyncResult.getOrElse(
    get(agentdEnvironment.workspaces({ environmentId: engine, input: {} }, MOUNT)),
    () => null,
  );
  return listed?.state === "listed" ? listed.workspaces : null;
}).pipe(Atom.withLabel("agentd-listed-workspaces"));

/** Engine's workspaces and where new ones open, as it last said; null while either isn't known. */
const cloudWorkspacesAtom = Atom.make((get): CloudWorkspaces | null => {
  const engine = get(primaryEnvironmentIdAtom);
  if (engine === null) return null;
  const workspaces = get(listedWorkspacesAtom);
  const defaults = AsyncResult.getOrElse(
    get(agentdEnvironment.workspaceDefaults({ environmentId: engine, input: {} }, MOUNT)),
    () => null,
  );
  const place = defaults === null ? null : workspacePlace(defaults);
  return workspaces !== null && place !== null ? { workspaces, place } : null;
}).pipe(Atom.withLabel("agentd-cloud-workspaces"));

/** Engine is being asked for its list: what the last one lacks can be on it. */
export const listingWorkspacesAtom = Atom.make((get): boolean => {
  const engine = get(primaryEnvironmentIdAtom);
  if (engine === null) return false;
  const listed = get(agentdEnvironment.workspaces({ environmentId: engine, input: {} }, MOUNT));
  return AsyncResult.isInitial(listed) || listed.waiting;
}).pipe(Atom.withLabel("agentd-listing-workspaces"));

/** When Engine's list as it stands came in; null when it has none, as after one that failed. */
export const workspacesListedAtAtom = Atom.make((get): number | null => {
  const engine = get(primaryEnvironmentIdAtom);
  if (engine === null) return null;
  const result = get(agentdEnvironment.workspaces({ environmentId: engine, input: {} }, MOUNT));
  const last = AsyncResult.isFailure(result)
    ? Option.getOrUndefined(result.previousSuccess)
    : result;
  return last !== undefined && AsyncResult.isSuccess(last) && last.value.state !== "failed"
    ? last.timestamp
    : null;
}).pipe(Atom.withLabel("agentd-workspaces-listed-at"));

const NONE_LISTED: ReadonlyArray<AgentdWorkspace> = [];

/** Engine's workspaces, asked only by an app that has one as a machine. */
export const machineWorkspacesAtom = Atom.make((get) =>
  get(cloudMachinesAtom).size === 0 ? NONE_LISTED : (get(listedWorkspacesAtom) ?? NONE_LISTED),
).pipe(Atom.withLabel("agentd-machine-workspaces"));

export const cloudMachinesAtom = Atom.make((get) => {
  const catalog = get(environmentCatalog.catalogValueAtom);
  const marks = get(marksAtom);
  // The app's own server is where it runs, never a workspace this computer connected.
  const saved = (id: EnvironmentId) => {
    const tag = catalog.entries.get(id)?.target._tag;
    return tag !== undefined && tag !== "PrimaryConnectionTarget";
  };
  // Engine is asked only by an app that has a workspace as a machine.
  const asks = Object.keys(marks).some((id) => saved(EnvironmentId.make(id)));
  const there = asks ? get(cloudWorkspacesAtom) : null;
  const others =
    (asks ? get(listedWorkspacesAtom) : null)?.filter(
      (each) => !["ours", "unready"].includes(standingOf(each)),
    ) ?? [];
  const lastUsed = new Set(
    Object.values(get(cloudAccountsAtom)).flatMap(
      (account) => (there === null ? account.workspace : lastUsedThere(account, there)) ?? [],
    ),
  );
  const next = cloudMachinesOf(
    marks,
    lastUsed,
    saved,
    there,
    new Set(others.map(({ name }) => name)),
  );
  // The catalog changes far more often than which saved machines are workspaces.
  const previous = Option.getOrNull(get.self<typeof next>());
  return previous !== null && sameMachines(previous, next) ? previous : next;
}).pipe(Atom.withLabel("agentd-cloud-machines"));

/** What every view of the environments reads, so each names a Cloud workspace the same way. */
export const labelledCatalogValueAtom = Atom.make((get) => {
  get.addFinalizer(onMessagesChange(() => get.refreshSelf()));
  return withCloudLabels(
    get(environmentCatalog.catalogValueAtom),
    get(cloudMachinesAtom),
    m(msg("Cloud")),
  );
}).pipe(Atom.withLabel("agentd-labelled-catalog"));

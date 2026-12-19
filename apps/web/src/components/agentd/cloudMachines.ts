import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { msg, onCurrentMessagesChange } from "gt-react";

import { environmentCatalog } from "~/connection/catalog";
import { m } from "~/i18n/messages";
import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "../../hooks/useLocalStorage";
import {
  cloudMachinesOf,
  sameMachines,
  withCloudLabels,
  withMark,
  withoutMark,
} from "./cloudMachines.logic";
import { CLOUD_ACCOUNTS_KEY, CloudAccounts } from "./cloudRun.logic";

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
const accountsAtom = storedAtom(CLOUD_ACCOUNTS_KEY, {}, CloudAccounts);

export const cloudMachinesAtom = Atom.make((get) => {
  const catalog = get(environmentCatalog.catalogValueAtom);
  const lastUsed = new Set(
    Object.values(get(accountsAtom)).flatMap((account) => account.workspace ?? []),
  );
  // The app's own server is where it runs, never a workspace this computer connected.
  const next = cloudMachinesOf(get(marksAtom), lastUsed, (id) => {
    const tag = catalog.entries.get(id)?.target._tag;
    return tag !== undefined && tag !== "PrimaryConnectionTarget";
  });
  // The catalog changes far more often than which saved machines are workspaces.
  const previous = Option.getOrNull(get.self<typeof next>());
  return previous !== null && sameMachines(previous, next) ? previous : next;
}).pipe(Atom.withLabel("agentd-cloud-machines"));

/** What every view of the environments reads, so each names a Cloud workspace the same way. */
export const labelledCatalogValueAtom = Atom.make((get) => {
  get.addFinalizer(onCurrentMessagesChange(() => get.refreshSelf()));
  return withCloudLabels(
    get(environmentCatalog.catalogValueAtom),
    get(cloudMachinesAtom),
    m(msg("Cloud")),
  );
}).pipe(Atom.withLabel("agentd-labelled-catalog"));

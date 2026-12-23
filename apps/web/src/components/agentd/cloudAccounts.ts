import { useAtomValue } from "@effect/atom-react";
import { EnvironmentRegistry, EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import {
  createRuntimeCommand,
  executeAtomQuery,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId, type LibraosGatewayAccount } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { useEffect, useRef } from "react";
import { create } from "zustand";

import { connectionAtomRuntime } from "~/connection/runtime";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "../../hooks/useLocalStorage";
import { agentdEnvironment } from "../../lib/agentdState";
import { libraosGatewayQueries } from "../../lib/libraosGatewayState";
import { libraosAccountKey } from "../../lib/libraosGatewayState.logic";
import { environmentPresentations } from "../../state/presentation";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { environmentShell } from "../../state/shell";
import { cloudMachinesAtom, listingWorkspacesAtom, machineWorkspacesAtom } from "./cloudMachines";
import { standingOf } from "./cloudRun.logic";
import { useCompanyCloud } from "./companyCloud";

// A Cloud workspace belongs to the LibraOS account that opened it (core#2181). While another one is
// signed in here its machine is kept apart: disconnected, its chats listed as offline, and nothing
// sent there. LibraOS Engine says which workspaces the key it holds now can manage; the accounts
// kept here only say when that has to be asked again, and what the other account is called.

/** The account each Cloud workspace's machine was connected with, as the app then named it. */
const MachineAccounts = Schema.Record(
  Schema.String,
  Schema.Struct({ email: Schema.String, workspace: Schema.String }),
);
type MachineAccounts = typeof MachineAccounts.Type;
const MACHINE_ACCOUNTS_KEY = "libraos:cloud-machine-accounts:v1";
const NO_ACCOUNTS: MachineAccounts = {};

const machineAccountsAtom = Atom.make((get) => {
  get.addFinalizer(subscribeLocalStorageKey(MACHINE_ACCOUNTS_KEY, () => get.refreshSelf()));
  return readLocalStorageValue(MACHINE_ACCOUNTS_KEY, NO_ACCOUNTS, MachineAccounts);
}).pipe(Atom.withLabel("agentd-cloud-machine-accounts"));

function rememberAccount(environmentId: EnvironmentId, account: LibraosGatewayAccount) {
  const known = appAtomRegistry.get(machineAccountsAtom)[environmentId];
  if (known && libraosAccountKey(known) === libraosAccountKey(account)) return;
  writeLocalStorageValue(
    MACHINE_ACCOUNTS_KEY,
    (accounts) => ({ ...accounts, [environmentId]: account }),
    NO_ACCOUNTS,
    MachineAccounts,
  );
}

/** Who is signed in here: null for nobody, or a pasted key; undefined while that isn't read. */
const signedInAtom = Atom.make((get): LibraosGatewayAccount | null | undefined => {
  const engine = get(primaryEnvironmentIdAtom);
  return engine === null ? undefined : get(libraosGatewayQueries.signedIn(engine));
}).pipe(Atom.withLabel("agentd-cloud-signed-in"));

/** Changes with who is signed in here; null while that isn't read. */
export function readSignedInKey(): string | null {
  const signedIn = appAtomRegistry.get(signedInAtom);
  return signedIn === undefined ? null : libraosAccountKey(signedIn);
}

/** Whether another account than `since` (null when that wasn't read) is signed in here now. */
export const signedInChanged = (since: string | null) =>
  since !== null && since !== readSignedInKey();

/** A machine that may be another account's. */
export interface MachineInDoubt {
  /**
   * LibraOS Engine's list says it can't be used; else another account than its own is signed in
   * now, and Engine has still to say if that one may use it, or couldn't.
   */
  readonly known: boolean;
  /**
   * The account to sign in to for it, without its name while the app never saw that. Null when it
   * is the one signed in, or nothing says which.
   */
  readonly account: { readonly email: string; readonly workspace: string } | null;
}

/** By machine: the account LibraOS Engine said may use it, though another one connected it. */
const clearedAtom = Atom.make<ReadonlyMap<EnvironmentId, string>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("agentd-cloud-machines-cleared"),
);

export const machinesInDoubtAtom = Atom.make((get): ReadonlyMap<EnvironmentId, MachineInDoubt> => {
  const inDoubt = new Map<EnvironmentId, MachineInDoubt>();
  const machines = get(cloudMachinesAtom);
  if (machines.size === 0) return inDoubt;
  const accounts = get(machineAccountsAtom);
  const listed = new Map(get(machineWorkspacesAtom).map((each) => [each.environmentId, each]));
  for (const environmentId of machines.keys()) {
    const account = accounts[environmentId];
    const workspace = listed.get(environmentId);
    const standing = workspace === undefined ? "ours" : standingOf(workspace);
    const signedIn = get(signedInAtom);
    const key = signedIn === undefined ? undefined : libraosAccountKey(signedIn);
    const cleared = key !== undefined && key === get(clearedAtom).get(environmentId);
    if (standing === "others" || standing === "gone" || (standing === "unsaid" && !cleared)) {
      const email = standing === "gone" ? undefined : workspace?.connectedWith?.email;
      const name = account?.email.toLowerCase() === email?.toLowerCase() ? account?.workspace : "";
      inDoubt.set(environmentId, {
        known: standing !== "unsaid",
        account: email === undefined ? null : { email, workspace: name ?? "" },
      });
    } else if (account !== undefined && key !== undefined && !cleared) {
      if (key !== libraosAccountKey(account)) inDoubt.set(environmentId, { known: false, account });
    }
  }
  return inDoubt;
}).pipe(Atom.withLabel("agentd-cloud-machines-in-doubt"));

/**
 * The machine Cloud uses for the account signed in now. Null also between a switch and LibraOS
 * Engine's next list, which until then calls the other account's workspace Cloud.
 */
export const cloudEnvironmentAtom = Atom.make((get): EnvironmentId | null => {
  const inDoubt = get(machinesInDoubtAtom);
  for (const [environmentId, { cloud }] of get(cloudMachinesAtom))
    if (cloud && !inDoubt.has(environmentId)) return environmentId;
  return null;
}).pipe(Atom.withLabel("agentd-cloud-environment"));

/** What the app knows now says that the machine may be another account's. */
export const mayBeAnothers = (environmentId: EnvironmentId) =>
  appAtomRegistry.get(machinesInDoubtAtom).has(environmentId);

/**
 * Whether LibraOS Engine has to be asked before anything is sent to that machine: also before its
 * first list since the app started, which a gateway that doesn't answer holds up, unless the
 * account signed in now is known to have connected it.
 */
export function isInDoubt(environmentId: EnvironmentId): boolean {
  if (mayBeAnothers(environmentId)) return true;
  if (!appAtomRegistry.get(cloudMachinesAtom).has(environmentId)) return false;
  const account = appAtomRegistry.get(machineAccountsAtom)[environmentId];
  if (account !== undefined && libraosAccountKey(account) === readSignedInKey()) return false;
  const listed = appAtomRegistry.get(machineWorkspacesAtom);
  return (
    !listed.some((each) => each.environmentId === environmentId) &&
    appAtomRegistry.get(listingWorkspacesAtom)
  );
}

interface KeptApart {
  /** Machines a Send was kept back from, until LibraOS Engine says that they may be used. */
  readonly refused: ReadonlySet<EnvironmentId>;
  /** Machines this app disconnected, which come back with their account. */
  readonly apart: ReadonlySet<EnvironmentId>;
}

const useKeptApartStore = create<KeptApart>(() => ({ refused: new Set(), apart: new Set() }));

/** True when that changed it. */
function note(key: keyof KeptApart, environmentId: EnvironmentId, on: boolean): boolean {
  const before = useKeptApartStore.getState()[key];
  if (before.has(environmentId) === on) return false;
  const next = new Set(before);
  if (on) next.add(environmentId);
  else next.delete(environmentId);
  useKeptApartStore.setState({ [key]: next });
  return true;
}

/** Why nothing is sent to that machine now; null when it can be used. */
export function useKeptApart(environmentId: EnvironmentId | null): MachineInDoubt | null {
  const inDoubt = useAtomValue(machinesInDoubtAtom);
  const { refused, apart } = useKeptApartStore();
  const machine = environmentId === null ? undefined : inDoubt.get(environmentId);
  if (environmentId === null || machine === undefined) return null;
  return machine.known || refused.has(environmentId) || apart.has(environmentId) ? machine : null;
}

/**
 * Whether a Send may go to that machine. LibraOS Engine is asked when another account than the
 * machine's is signed in, or its last list ruled the machine out or couldn't tell: a gateway key
 * the person set by hand stays theirs through any sign-in. Not known, it may not.
 */
export async function maySendTo(environmentId: EnvironmentId): Promise<boolean> {
  const engine = appAtomRegistry.get(primaryEnvironmentIdAtom);
  if (engine === null || !isInDoubt(environmentId)) return true;
  const asker = readSignedInKey();
  const doubted = mayBeAnothers(environmentId);
  const listed = await executeAtomQuery(
    appAtomRegistry,
    agentdEnvironment.workspaces({ environmentId: engine, input: {} }),
    { reportFailure: false, refresh: true },
  );
  const workspace =
    listed._tag === "Success" && listed.value.state === "listed"
      ? listed.value.workspaces.find((each) => each.environmentId === environmentId)
      : undefined;
  // One that Engine doesn't list, or couldn't, can be used unless something says it is another's.
  const theirs =
    workspace === undefined
      ? !doubted && !mayBeAnothers(environmentId)
      : standingOf(workspace) === "ours";
  // Another sign-in while Engine was asked: its answer can be of before that.
  const may = theirs && !signedInChanged(asker);
  note("refused", environmentId, !may);
  if (may && workspace !== undefined && asker !== null)
    appAtomRegistry.set(
      clearedAtom,
      new Map(appAtomRegistry.get(clearedAtom)).set(environmentId, asker),
    );
  return may;
}

/**
 * Ends or takes up this app's own connection to a machine. Unlike the switch in Environments it
 * leaves its chats listed, and nothing inside the workspace is told or stopped.
 */
const setReached = createRuntimeCommand(connectionAtomRuntime, {
  label: "agentd-cloud-machine-reached",
  execute: ({ environmentId, reached }: { environmentId: EnvironmentId; reached: boolean }) =>
    EnvironmentRegistry.EnvironmentRegistry.pipe(
      Effect.flatMap((registry) =>
        registry.run(
          environmentId,
          EnvironmentSupervisor.EnvironmentSupervisor.pipe(
            Effect.flatMap((supervisor) => (reached ? supervisor.connect : supervisor.disconnect)),
          ),
        ),
      ),
      Effect.catchTags({ EnvironmentNotRegisteredError: () => Effect.void }),
    ),
});

/**
 * The machines of other accounts whose chats this app has: one never read has none to keep listed,
 * and the app's start waits for them. As one text, which stays the same while they do.
 */
const readMachinesAtom = Atom.make((get) =>
  get(machineWorkspacesAtom)
    .flatMap((workspace) => {
      const { environmentId } = workspace;
      if (environmentId === undefined || standingOf(workspace) !== "others") return [];
      const shell = get(environmentShell.stateValueAtom(EnvironmentId.make(environmentId)));
      return Option.isSome(shell.snapshot) ? [environmentId] : [];
    })
    .join("\n"),
).pipe(Atom.withLabel("agentd-cloud-machines-read"));

/**
 * Follows who is signed in: another account's Cloud machine is disconnected, and connected again
 * once its own account is back. LibraOS Engine is read again after each change of either.
 */
export function CloudAccountKeeper({ engine }: { readonly engine: EnvironmentId }) {
  const machines = useAtomValue(cloudMachinesAtom);
  const workspaces = useAtomValue(machineWorkspacesAtom);
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const readMachines = useAtomValue(readMachinesAtom).split("\n");
  const signedIn = useAtomValue(machines.size === 0 ? NOBODY : signedInAtom);
  // Its key comes a moment after the sign-in, and only then does Engine list by it.
  const company = useCompanyCloud(machines.size > 0).state;
  const unlisted = [...machines.keys()].filter(
    (id) => !workspaces.some((workspace) => workspace.environmentId === id),
  );
  const now =
    signedIn === undefined
      ? null
      : JSON.stringify([libraosAccountKey(signedIn), company, unlisted.toSorted()]);
  const read = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads LibraOS Engine's list again after a sign-in, sign-out or switch, which it doesn't announce
  useEffect(() => {
    if (now === null || read.current === now) return;
    const first = read.current === null;
    read.current = now;
    if (first) return;
    const target = { environmentId: engine, input: {} };
    appAtomRegistry.refresh(agentdEnvironment.workspaces(target));
    appAtomRegistry.refresh(agentdEnvironment.workspaceDefaults(target));
  }, [engine, now]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- brings this app's connections in line with whose workspaces LibraOS Engine says they are
  useEffect(() => {
    for (const workspace of workspaces) {
      if (workspace.environmentId === undefined) continue;
      const environmentId = EnvironmentId.make(workspace.environmentId);
      const presentation = presentations.get(environmentId);
      const standing = standingOf(workspace);
      if (presentation === undefined || environmentId === engine || standing === "unsaid") continue;
      const reach = (reached: boolean) =>
        void runAtomCommand(
          appAtomRegistry,
          setReached,
          { environmentId, reached },
          { reportFailure: false },
        );
      if (standing === "others") {
        if (presentation.connection.phase === "available") continue;
        if (!readMachines.includes(environmentId)) continue;
        note("apart", environmentId, true);
        reach(false);
        continue;
      }
      const { connectedWith } = workspace;
      if (connectedWith?.signedIn === true && connectedWith.workspace !== null)
        rememberAccount(environmentId, {
          email: connectedWith.email,
          workspace: connectedWith.workspace,
        });
      if (standing === "ours") note("refused", environmentId, false);
      // Off in Environments meanwhile, it stays off.
      if (note("apart", environmentId, false) && presentation.entry.enabled) reach(true);
    }
  });
  return null;
}

const NOBODY = Atom.make((): LibraosGatewayAccount | null | undefined => undefined).pipe(
  Atom.withLabel("agentd-cloud-signed-in:off"),
);

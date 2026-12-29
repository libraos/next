import { useAtomValue } from "@effect/atom-react";
import { EnvironmentRegistry, EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import {
  createRuntimeCommand,
  executeAtomQuery,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import type { AgentdWorkspace } from "@t3tools/contracts/agentd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { LibraosGatewayAccount } from "@t3tools/contracts/libraosGateway";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useRef } from "react";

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
import {
  cloudMachinesAtom,
  listingWorkspacesAtom,
  machineWorkspacesAtom,
  workspacesListedAtAtom,
} from "./cloudMachines";
import { standingOf } from "./cloudRun.logic";
import { useCompanyCloud } from "./companyCloud";
import { libraosWorkspace } from "./libraosAccount.logic";

// A Cloud workspace belongs to the LibraOS account that opened it (core#2181). While another one is
// signed in here its machine is kept apart: disconnected, its chats listed as offline, and nothing
// sent there. LibraOS Engine says which workspaces the key it holds now can manage; the accounts
// kept here only say when that has to be asked again, and what the other account is called.

/** The account each Cloud workspace's machine was connected with, as the app then named it. */
const MachineAccounts = Schema.Record(
  Schema.String,
  Schema.Struct({
    email: Schema.String,
    workspace: Schema.String,
    accountId: Schema.optionalKey(Schema.String),
  }),
);
type MachineAccounts = typeof MachineAccounts.Type;
const MACHINE_ACCOUNTS_KEY = "libraos:cloud-machine-accounts:v1";
const NO_ACCOUNTS: MachineAccounts = {};

const machineAccountsAtom = Atom.make((get) => {
  get.addFinalizer(subscribeLocalStorageKey(MACHINE_ACCOUNTS_KEY, () => get.refreshSelf()));
  return readLocalStorageValue(MACHINE_ACCOUNTS_KEY, NO_ACCOUNTS, MachineAccounts);
}).pipe(Atom.withLabel("agentd-cloud-machine-accounts"));

/**
 * Whether that machine is a Cloud workspace, or was one: removed, or its name taken by a new one, it
 * is no longer in `cloudMachinesAtom`, while its projects stay listed (core#2191).
 */
export const workspaceMachineAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      get(cloudMachinesAtom).has(environmentId) ||
      get(machineAccountsAtom)[environmentId] !== undefined,
  ).pipe(Atom.withLabel(`agentd-workspace-machine:${environmentId}`)),
);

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
   * now, or nothing says whose it is, and Engine has still to say if it may be used, or couldn't.
   */
  readonly known: boolean;
  /**
   * The account to sign in to for it, without its name while the app never saw that. Null when it
   * is the one signed in, or nothing says which.
   */
  readonly account: { readonly email: string; readonly workspace: string } | null;
  /** It is theirs, and connects again once LibraOS Engine has its key (core#2188). */
  readonly theirs?: true;
}

/** Nothing says whose it is. */
const UNTOLD: MachineInDoubt = { known: false, account: null };

interface KeptApart {
  /** Machines a Send was kept back from, until LibraOS Engine says that they may be used. */
  readonly refused: ReadonlySet<EnvironmentId>;
  /** Machines this app disconnected, which come back with their account. */
  readonly apart: ReadonlySet<EnvironmentId>;
}

const NONE_KEPT: KeptApart = { refused: new Set(), apart: new Set() };
const keptApartAtom = Atom.make(NONE_KEPT).pipe(
  Atom.keepAlive,
  Atom.withLabel("agentd-cloud-machines-kept-apart"),
);

/** By machine: the sign-in LibraOS Engine said may use it, whoever connected it. */
const clearedAtom = Atom.make<ReadonlyMap<EnvironmentId, string>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("agentd-cloud-machines-cleared"),
);

/** When the last sign-in, sign-out or switch here was; null for none since the app started. */
const answeredAtAtom = Atom.make((get): number | null => {
  const engine = get(primaryEnvironmentIdAtom);
  return engine === null ? null : get(libraosGatewayQueries.answeredAt(engine));
}).pipe(Atom.withLabel("agentd-cloud-signed-in-at"));

/** LibraOS Engine's list is from before that, and says nothing of the account signed in now. */
const listedBeforeAtom = Atom.make((get): boolean => {
  const listedAt = get(workspacesListedAtAtom);
  const answeredAt = get(answeredAtAtom);
  return listedAt !== null && answeredAt !== null && listedAt <= answeredAt;
}).pipe(Atom.withLabel("agentd-workspaces-listed-before"));

/**
 * The last sign-in, sign-out or switch here, once LibraOS Engine's list is from after it; null
 * before that, and for none since the app started.
 */
export const listedSignInAtom = Atom.make((get): number | null =>
  get(workspacesListedAtAtom) === null || get(listedBeforeAtom) ? null : get(answeredAtAtom),
).pipe(Atom.withLabel("agentd-cloud-listed-sign-in"));

/** The sign-in that counts now, as `clearedAtom` keeps it; undefined while nobody said whose. */
const signInAtom = Atom.make((get): string | undefined => {
  const signedIn = get(signedInAtom);
  return signedIn === undefined
    ? undefined
    : `${libraosAccountKey(signedIn)}\n${get(answeredAtAtom)}`;
}).pipe(Atom.withLabel("agentd-cloud-sign-in"));

/** Whether the account signed in now is known to have connected that machine. */
const isTheirsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): boolean => {
    const account = get(machineAccountsAtom)[environmentId];
    const signedIn = get(signedInAtom);
    if (account === undefined || signedIn === undefined) return false;
    // By name alone only until a switch here: it can be to another team of that name.
    const sure = account.accountId !== undefined || get(answeredAtAtom) === null;
    return sure && libraosAccountKey(account) === libraosAccountKey(signedIn);
  }).pipe(Atom.withLabel(`agentd-cloud-machine-theirs:${environmentId}`)),
);

/** Whether LibraOS Engine said that the account signed in now may use that machine. */
const isClearedAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): boolean => {
    const signIn = get(signInAtom);
    return signIn !== undefined && get(clearedAtom).get(environmentId) === signIn;
  }).pipe(Atom.withLabel(`agentd-cloud-machine-cleared:${environmentId}`)),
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
    const cleared = get(isClearedAtom(environmentId));
    if (standing === "others" || standing === "gone" || (standing === "unsaid" && !cleared)) {
      const owner = workspace?.connectedWith?.email;
      // Connected before accounts were kept, it is of one that isn't signed in now.
      const unnamed = workspace?.unmanaged === "no_key" ? "" : undefined;
      const email = standing === "gone" ? undefined : (owner ?? unnamed);
      const name = account?.email.toLowerCase() === email?.toLowerCase() ? account?.workspace : "";
      inDoubt.set(environmentId, {
        known: standing !== "unsaid",
        account: email === undefined ? null : { email, workspace: name ?? "" },
      });
    } else if (standing === "unready" && get(keptApartAtom).apart.has(environmentId)) {
      inDoubt.set(environmentId, { ...UNTOLD, theirs: true });
    } else if (cleared || get(isTheirsAtom(environmentId))) {
      continue;
    } else if (account !== undefined && key !== undefined && key !== libraosAccountKey(account)) {
      inDoubt.set(environmentId, { known: false, account });
    } else if (get(listedBeforeAtom)) {
      inDoubt.set(environmentId, UNTOLD);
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
 * The machines nothing says the account of while LibraOS Engine has no list, or is asked for one
 * that may have them: before the first since the app started, which a gateway that doesn't answer
 * holds up, and after one that failed. Not those the account signed in now is known to have
 * connected, or was told that it may use.
 */
const untoldMachinesAtom = Atom.make((get): ReadonlySet<EnvironmentId> => {
  const untold = new Set<EnvironmentId>();
  const machines = get(cloudMachinesAtom);
  const settled = get(workspacesListedAtAtom) !== null && !get(listingWorkspacesAtom);
  if (machines.size === 0 || (settled && !get(listedBeforeAtom))) return untold;
  const listed = new Set(get(machineWorkspacesAtom).map((each) => each.environmentId));
  for (const environmentId of machines.keys()) {
    if (listed.has(environmentId) || get(isClearedAtom(environmentId))) continue;
    if (!get(isTheirsAtom(environmentId))) untold.add(environmentId);
  }
  return untold;
}).pipe(Atom.withLabel("agentd-cloud-machines-untold"));

/** Whether LibraOS Engine has to be asked before anything is sent to that machine. */
export const isInDoubt = (environmentId: EnvironmentId): boolean =>
  mayBeAnothers(environmentId) || appAtomRegistry.get(untoldMachinesAtom).has(environmentId);

/** True when that changed it. */
function note(key: keyof KeptApart, environmentId: EnvironmentId, on: boolean): boolean {
  const kept = appAtomRegistry.get(keptApartAtom);
  const before = kept[key];
  if (before.has(environmentId) === on) return false;
  const next = new Set(before);
  if (on) next.add(environmentId);
  else next.delete(environmentId);
  appAtomRegistry.set(keptApartAtom, { ...kept, [key]: next });
  return true;
}

/** Why nothing is sent to that machine now; null when it can be used. */
export function useKeptApart(environmentId: EnvironmentId | null): MachineInDoubt | null {
  const inDoubt = useAtomValue(machinesInDoubtAtom);
  const untold = useAtomValue(untoldMachinesAtom);
  const { refused, apart } = useAtomValue(keptApartAtom);
  if (environmentId === null) return null;
  const machine = inDoubt.get(environmentId) ?? (untold.has(environmentId) ? UNTOLD : undefined);
  if (machine === undefined) return null;
  return machine.known || refused.has(environmentId) || apart.has(environmentId) ? machine : null;
}

/**
 * Whether a Send may go to that machine. LibraOS Engine is asked when another account than the
 * machine's is signed in, or its last list ruled the machine out, couldn't tell or failed: a
 * gateway key the person set by hand stays theirs through any sign-in. Not known, it may not.
 */
export async function maySendTo(environmentId: EnvironmentId): Promise<boolean> {
  const engine = appAtomRegistry.get(primaryEnvironmentIdAtom);
  if (engine === null || !isInDoubt(environmentId)) return true;
  const asker = readSignedInKey();
  const doubted = appAtomRegistry.get(machinesInDoubtAtom).get(environmentId);
  const listed = await executeAtomQuery(
    appAtomRegistry,
    agentdEnvironment.workspaces({ environmentId: engine, input: {} }),
    { reportFailure: false, refresh: true },
  );
  const list = listed._tag === "Success" && listed.value.state !== "failed" ? listed.value : null;
  const workspace =
    list?.state === "listed"
      ? list.workspaces.find((each) => each.environmentId === environmentId)
      : undefined;
  const standing = workspace === undefined ? null : standingOf(workspace);
  // One that isn't on Engine's list can be used unless something says it is another's, and theirs
  // that Engine has no key for unless this app keeps it apart until it has.
  const theirs =
    standing === null || standing === "unready"
      ? list !== null && doubted?.known !== true && !mayBeAnothers(environmentId)
      : standing === "ours";
  // Another sign-in while Engine was asked: its answer can be of before that.
  const may = theirs && !signedInChanged(asker);
  note("refused", environmentId, !may);
  const signIn = appAtomRegistry.get(signInAtom);
  if (may && workspace !== undefined && signIn !== undefined)
    appAtomRegistry.set(
      clearedAtom,
      new Map(appAtomRegistry.get(clearedAtom)).set(environmentId, signIn),
    );
  return may;
}

/**
 * What goes out past the message box, and so past its own hold: at once, or while its machine is
 * in doubt once LibraOS Engine says that it may. `wanted`: it still is, after that.
 */
export function sendOnceKnown(
  environmentId: EnvironmentId,
  send: () => unknown,
  wanted: () => boolean,
): void {
  if (!isInDoubt(environmentId)) return void send();
  void maySendTo(environmentId).then((may) => {
    if (wanted() && may) send();
  });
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

const RECHECK_MS = 5_000;

/** What the owner's account is called, when this app saw it signed in here; null when not. */
export function useMachineOwnerName(workspace: AgentdWorkspace): string | null {
  const accounts = useAtomValue(machineAccountsAtom);
  const { environmentId, connectedWith } = workspace;
  const account = environmentId === undefined ? undefined : accounts[environmentId];
  if (account?.email.toLowerCase() !== connectedWith?.email.toLowerCase()) return null;
  // The same person on another of their teams.
  if (account?.accountId !== connectedWith?.accountId) return null;
  return account === undefined ? null : libraosWorkspace(account);
}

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

  const { apart } = useAtomValue(keptApartAtom);
  const unready = workspaces.some(
    (workspace) =>
      workspace.environmentId !== undefined &&
      apart.has(EnvironmentId.make(workspace.environmentId)) &&
      standingOf(workspace) === "unready",
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- LibraOS Engine doesn't announce that it has the key of a machine this app keeps apart
  useEffect(() => {
    if (!unready) return;
    const target = agentdEnvironment.workspaces({ environmentId: engine, input: {} });
    const timer = window.setInterval(() => appAtomRegistry.refresh(target), RECHECK_MS);
    return () => window.clearInterval(timer);
  }, [engine, unready]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- brings this app's connections in line with whose workspaces LibraOS Engine says they are
  useEffect(() => {
    for (const workspace of workspaces) {
      if (workspace.environmentId === undefined) continue;
      const environmentId = EnvironmentId.make(workspace.environmentId);
      const presentation = presentations.get(environmentId);
      const standing = standingOf(workspace);
      if (presentation === undefined || environmentId === engine) continue;
      if (standing === "unsaid" || standing === "unready") continue;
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
          ...(connectedWith.accountId === undefined ? {} : { accountId: connectedWith.accountId }),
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

import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg } from "gt-react";
import { create } from "zustand";

import { m } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { agentdEnvironment, useAgentdStatus } from "../../lib/agentdState";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { cloudMachinesAtom } from "./cloudMachines";

/** A Cloud workspace's machine here, and the environment beside LibraOS Engine that keeps it. */
export interface CloudWorkspaceMachine {
  readonly engine: EnvironmentId;
  readonly environmentId: EnvironmentId;
  readonly name: string;
}

/** The Cloud workspace `environmentId` is the machine of, with Engine beside this app; else null. */
export function useCloudWorkspaceMachine(
  environmentId: EnvironmentId | null,
): CloudWorkspaceMachine | null {
  const machines = useAtomValue(cloudMachinesAtom);
  const engine = usePrimaryEnvironmentId();
  const machine = environmentId === null ? undefined : machines.get(environmentId);
  return engine === null || environmentId === null || environmentId === engine || !machine
    ? null
    : { engine, environmentId, name: machine.workspace };
}

export type CloudWorkersSetup =
  | { readonly kind: "running" }
  | { readonly kind: "done" }
  | { readonly kind: "failed"; readonly message: string };

/** By machine: the last "Set up workers" and how it ended, shared by every panel that shows it. */
const useSetupStore = create<Readonly<Record<string, CloudWorkersSetup>>>(() => ({}));

/**
 * The same step Connect and Wake take (core#2083): Engine's `gateway` machine action gives the
 * workspace's Engine the workspace's LibraOS key for its workers, unless they have a model already.
 */
async function setUpWorkers(machine: CloudWorkspaceMachine): Promise<CloudWorkersSetup> {
  const result = await runAtomCommand(
    appAtomRegistry,
    agentdEnvironment.workspaceMachine,
    { environmentId: machine.engine, input: { name: machine.name, action: "gateway" } },
    { reportFailure: false },
  );
  const answer = result._tag === "Success" ? result.value : null;
  const failed = (message: string) => ({ kind: "failed", message }) as const;
  if (answer?.kind === "error") return failed(answer.error.message);
  if (answer?.kind !== "gateway")
    return failed(m(msg("LibraOS Engine didn’t finish the command.")));
  // Its server started again on the new key: reach it now rather than at the next retry.
  if (answer.gateway === "given" || answer.restarted === true)
    await (await import("./cloudWake")).reconnect(machine.environmentId);
  if (answer.workers === "set" || answer.workers === "ready") return { kind: "done" };
  if (answer.gateway === "workspace")
    return failed(
      m(
        msg(
          "Your cloud workspace’s workers get their key for your own gateway when the workspace wakes. Wake it from Machines, then try again.",
        ),
      ),
    );
  if (answer.gateway === "old_server")
    return failed(
      m(
        msg(
          "Your cloud workspace runs a LibraOS Next too old to take a LibraOS key. Connect it again from Machines to update it.",
        ),
      ),
    );
  if (answer.workers === "failed")
    return failed(
      m(msg("Your cloud workspace’s workers didn’t get the LibraOS key. Try again in a minute.")),
    );
  return failed(
    m(
      msg(
        "LibraOS Engine couldn’t tell whether your cloud workspace’s workers have a model. Try again in a minute.",
      ),
    ),
  );
}

/**
 * A Cloud workspace's workers: whether this app may set them up, the last try, and the step
 * itself, which reads LibraOS Engine's checks again once it is done.
 */
export function useCloudWorkers(machine: CloudWorkspaceMachine) {
  const { environmentId } = machine;
  const allowed = useAtomValue(agentdEnvironment.workspaceMachine.permissionAtom(machine.engine));
  const setup = useSetupStore((state) => state[environmentId] ?? null);
  const status = useAgentdStatus(environmentId);
  const run = async () => {
    if (useSetupStore.getState()[environmentId]?.kind === "running") return;
    useSetupStore.setState({ [environmentId]: { kind: "running" } });
    const outcome = await setUpWorkers(machine).catch((cause: unknown): CloudWorkersSetup => ({
      kind: "failed",
      message: cause instanceof Error ? cause.message : m(msg("An error occurred.")),
    }));
    useSetupStore.setState({ [environmentId]: outcome });
    if (outcome.kind === "done") status.refresh();
  };
  return { allowed, setup, run };
}

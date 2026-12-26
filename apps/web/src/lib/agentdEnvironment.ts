import { createAgentdEnvironmentAtoms } from "@t3tools/client-runtime/state/agentd";

import { connectionAtomRuntime } from "../connection/runtime";

/**
 * agentd's atoms; read `permissionAtom` on a command to decide whether to offer it. Apart from
 * `agentdState`, whose hooks read the environments, so the environments' own names can read them.
 */
export const agentdEnvironment = createAgentdEnvironmentAtoms(connectionAtomRuntime);

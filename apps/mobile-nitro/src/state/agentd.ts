import { createAgentdEnvironmentAtoms } from "@t3tools/client-runtime/state/agentd";

import { connectionAtomRuntime } from "../connection/runtime.ts";

/** LibraOS Engine's atoms, as apps/mobile's. */
export const agentdEnvironment = createAgentdEnvironmentAtoms(connectionAtomRuntime);

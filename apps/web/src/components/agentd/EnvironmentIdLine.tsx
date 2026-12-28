import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";

import { workspaceMachineAtom } from "./cloudAccounts";

/** Tells an environment from others of its name: its id, or for a Cloud workspace what it is. */
export function EnvironmentIdLine({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  return useAtomValue(workspaceMachineAtom(environmentId)) ? gt`Cloud workspace` : environmentId;
}

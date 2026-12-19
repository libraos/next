import { useAtomMount } from "@effect/atom-react";

import { accountSessionEndsAtom } from "./consoleAccountCommands";

/** Removes the account's computers whenever its session ends, not only from the sign-out button. */
export function AccountSessionCoordinator() {
  useAtomMount(accountSessionEndsAtom);
  return null;
}

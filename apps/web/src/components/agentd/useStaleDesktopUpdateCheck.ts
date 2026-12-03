import { useEffect } from "react";

/** Opening Settings asks the desktop app to look for a release when its last check is old. */
export function useStaleDesktopUpdateCheck(): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the desktop updater once per Settings visit; it throttles and owns the result
  useEffect(() => {
    const bridge = window.desktopBridge;
    if (typeof bridge?.checkForUpdate !== "function") return;
    // The Version row reports the outcome through the update state, so a failure needs no toast.
    void bridge.checkForUpdate({ ifStale: true }).catch(() => undefined);
  }, []);
}

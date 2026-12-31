import type { ScopedProjectRef } from "@t3tools/contracts/environment";

import { useCommandPaletteStore } from "../../commandPaletteStore";

let awaited: { session: number; onAdded: (ref: ScopedProjectRef) => void } | null = null;

/** Runs `onAdded` once if the palette session now open adds a project, even after it closes. */
export function onPaletteProjectAdded(onAdded: (ref: ScopedProjectRef) => void): void {
  awaited = { session: useCommandPaletteStore.getState().session, onAdded };
}

export function notifyProjectAdded(ref: ScopedProjectRef): void {
  const current = awaited;
  awaited = null;
  if (current?.session === useCommandPaletteStore.getState().session) current.onAdded(ref);
}

import type * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";

import { readLocalStorageValue, subscribeLocalStorageKey } from "../../hooks/useLocalStorage";

/** What this app keeps under `key`, as any window of it last wrote it. */
export function storedAtom<T, E>(key: string, initial: T, schema: Schema.Codec<T, E>) {
  return Atom.make((get) => {
    if (typeof window !== "undefined")
      get.addFinalizer(subscribeLocalStorageKey(key, () => get.refreshSelf()));
    return readLocalStorageValue(key, initial, schema);
  }).pipe(Atom.withLabel(`agentd-stored:${key}`));
}

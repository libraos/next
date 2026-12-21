import { getMessages, mSource, onLocaleChange, type M, type Msg } from "gt-react";

export type MessageResolver = M;

/** `T` as a constant table holds it: its `label` is still a `msg()` message for `m()` to resolve. */
export type Unresolved<T> = T extends unknown
  ? Omit<T, "label"> & { readonly label: string | Msg }
  : never;

let resolver: M | null = null;
let generation = 0;
let started = false;
const listeners = new Set<() => void>();

function load(): void {
  const mine = ++generation;
  void getMessages().then(
    (next) => {
      if (mine !== generation) return;
      resolver = next;
      // A copy: a listener that rebuilds its atom subscribes again, which would never end.
      for (const listener of Array.from(listeners)) listener();
    },
    // GT is not set up (a unit test without it): the source text is all there is.
    () => undefined,
  );
}

function start(): void {
  if (started) return;
  started = true;
  onLocaleChange(load);
  load();
}

/**
 * Resolves a `msg()` message outside React at call time: the source text until the language's
 * catalog has loaded. Not gt-i18n's own `m`: a production gt-react build never fills the cache
 * that one reads, so it throws there.
 */
export const m = ((message, values) => {
  start();
  return (resolver ?? mSource)(message, values);
}) as M;

/** Runs `listener` each time `m` starts answering in a language's loaded catalog. */
export function onMessagesChange(listener: () => void): () => void {
  start();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

import { relayHostLabelOfUrl } from "@t3tools/relay-session/route";
import { useSyncExternalStore } from "react";

import { browserRelayTransport } from "./browserRelayTransport";

/**
 * fetch for code outside the runtime's HTTP client: a relay address goes through its host's
 * encrypted tunnel, every other URL to the browser's fetch unchanged.
 */
export const relayFetch: typeof globalThis.fetch = browserRelayTransport.fetch((input, init) =>
  // Called as the caller called it, so a URL that is not a relay address sees no difference.
  init === undefined ? globalThis.fetch(input) : globalThis.fetch(input, init),
);

// Anchored and limited to the authority, so a long data: or blob: URL is rejected at once.
const RELAY_ADDRESS = /^https:\/\/[^/?#]+\.relay\.invalid(?::\d+)?(?:[/?#]|$)/i;

/** True for an address made by relayBaseUrl, which nothing outside the relay transport can load. */
export const isRelayResourceUrl = (url: string): boolean =>
  RELAY_ADDRESS.test(url) && relayHostLabelOfUrl(url) !== null;

/**
 * What the element loading the URL shows. An object URL is the app's own origin, even opened in a
 * tab outside its sandboxed frame, so it never carries a page: a type the element does not expect
 * becomes a download, and a page or SVG goes as a data: URL, whose origin is always opaque.
 */
export type RelayResourceKind =
  /** <img>: raster images, and SVG as a data: URL. */
  | "image"
  /** <video> and <audio>. */
  | "media"
  /** An unsandboxed PDF frame or PDF.js. */
  | "pdf"
  /** A frame sandboxed without allow-same-origin: a page as a data: URL, anything else as sent. */
  | "document";

const servesAs = (kind: RelayResourceKind, type: string): boolean => {
  switch (kind) {
    case "image":
      return type.startsWith("image/") && type !== "image/svg+xml";
    case "media":
      return type.startsWith("audio/") || type.startsWith("video/");
    case "pdf":
      return type === "application/pdf";
    case "document":
      return (
        (type.startsWith("image/") && type !== "image/svg+xml") ||
        type.startsWith("audio/") ||
        type.startsWith("video/") ||
        type === "application/pdf" ||
        type === "text/plain"
      );
  }
};

// A page bigger than this is not shown through the relay rather than held as one huge string.
const MAX_DATA_URL_BYTES = 32 * 1024 * 1024;

const dataUrl = async (blob: Blob, type: string): Promise<string> => {
  if (blob.size > MAX_DATA_URL_BYTES) throw new Error("Too large to show through the relay.");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return `data:${type};base64,${btoa(binary)}`;
};

const loadObjectUrl = async (
  fetch: typeof globalThis.fetch,
  url: string,
  kind: RelayResourceKind,
  signal: AbortSignal,
): Promise<string> => {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`The host answered ${response.status}.`);
  const blob = await response.blob();
  const type = (blob.type.split(";", 1)[0] ?? "").trim().toLowerCase();
  if (kind === "image" && type === "image/svg+xml") return dataUrl(blob, type);
  if (kind === "document" && !servesAs(kind, type)) {
    return dataUrl(blob, blob.type.replaceAll(" ", "") || "application/octet-stream");
  }
  return URL.createObjectURL(
    servesAs(kind, type) ? blob : new Blob([blob], { type: "application/octet-stream" }),
  );
};

const revoke = (url: string) => {
  if (url.startsWith("blob:")) URL.revokeObjectURL(url);
};

type Shown =
  | { readonly _tag: "Loading" }
  | { readonly _tag: "Failed" }
  | { readonly _tag: "Ready"; readonly url: string };

interface Entry {
  refs: number;
  shown: Shown;
  readonly listeners: Set<() => void>;
  readonly controller: AbortController;
  dropTimer: ReturnType<typeof setTimeout> | undefined;
}

const LOADING: Shown = { _tag: "Loading" };
const FAILED: Shown = { _tag: "Failed" };
const noop = () => {};

/**
 * Object URLs for relay addresses, one per address and kind while any element shows it. The
 * bytes stay a while after the last element unmounts, so a row scrolled back into view or a
 * remount does not fetch them again.
 */
export function makeRelayResources(
  fetch: typeof globalThis.fetch,
  options: { readonly releaseDelayMs?: number } = {},
) {
  const releaseDelayMs = options.releaseDelayMs ?? 30_000;
  const entries = new Map<string, Entry>();

  const drop = (key: string, entry: Entry) => {
    if (entries.get(key) === entry) entries.delete(key);
    entry.controller.abort();
    if (entry.shown._tag === "Ready") revoke(entry.shown.url);
  };

  const show = (entry: Entry, shown: Shown) => {
    entry.shown = shown;
    for (const listener of entry.listeners) listener();
  };

  const acquire = (key: string, url: string, kind: RelayResourceKind): Entry => {
    let entry = entries.get(key);
    if (entry === undefined) {
      const created: Entry = {
        refs: 0,
        shown: LOADING,
        listeners: new Set(),
        controller: new AbortController(),
        dropTimer: undefined,
      };
      entries.set(key, created);
      loadObjectUrl(fetch, url, kind, created.controller.signal).then(
        (objectUrl) => {
          if (entries.get(key) === created) show(created, { _tag: "Ready", url: objectUrl });
          else revoke(objectUrl);
        },
        () => {
          if (entries.get(key) === created) show(created, FAILED);
        },
      );
      entry = created;
    }
    clearTimeout(entry.dropTimer);
    entry.dropTimer = undefined;
    entry.refs += 1;
    return entry;
  };

  const release = (key: string, entry: Entry) => {
    entry.refs -= 1;
    if (entry.refs > 0) return;
    entry.dropTimer = setTimeout(() => drop(key, entry), releaseDelayMs);
  };

  const target = (src: string | null | undefined, kind: RelayResourceKind) => {
    if (src === null || src === undefined || !isRelayResourceUrl(src)) return null;
    const hash = src.indexOf("#");
    const url = hash < 0 ? src : src.slice(0, hash);
    return { key: `${kind} ${url}`, url, fragment: hash < 0 ? "" : src.slice(hash) };
  };

  /**
   * The URL to give an element: any URL but a relay address as it is; a relay address as an
   * object URL of its bytes (its fragment kept) once a subscriber has fetched them through the
   * relay transport, undefined until then, and the address itself once the fetch failed so the
   * element reports its own error.
   */
  const read = (src: string | null | undefined, kind: RelayResourceKind): string | undefined => {
    const relay = target(src, kind);
    if (relay === null) return src ?? undefined;
    const shown = entries.get(relay.key)?.shown;
    if (shown?._tag === "Ready") return `${shown.url}${relay.fragment}`;
    return shown?._tag === "Failed" ? (src ?? undefined) : undefined;
  };

  /** Holds the bytes of a relay address, fetching them on first use; a no-op for any other URL. */
  const subscribe = (
    src: string | null | undefined,
    kind: RelayResourceKind,
    onChange: () => void,
  ): (() => void) => {
    const relay = target(src, kind);
    if (relay === null) return noop;
    const entry = acquire(relay.key, relay.url, kind);
    entry.listeners.add(onChange);
    return () => {
      entry.listeners.delete(onChange);
      release(relay.key, entry);
    };
  };

  /** With `wanted` false a relay address is not fetched yet, as for a video not scrolled into view. */
  const useUrl = (
    src: string | null | undefined,
    kind: RelayResourceKind,
    wanted = true,
  ): string | undefined =>
    useSyncExternalStore(
      (onChange) => (wanted ? subscribe(src, kind, onChange) : noop),
      () => (wanted || target(src, kind) === null ? read(src, kind) : undefined),
    );

  return { read, subscribe, useUrl };
}

const relayResources = makeRelayResources(relayFetch);

export const useRelayResourceUrl = relayResources.useUrl;

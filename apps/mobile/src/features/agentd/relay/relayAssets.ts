import { relayHostLabelOfUrl } from "@t3tools/relay-session/route";
import type { File } from "expo-file-system";

// Loaded on use so modules that only check addresses keep the relay runtime out of their graph.
export const relayFetch = async (...args: Parameters<typeof fetch>) =>
  (await import("./relayTransport")).relayAwareFetch(...args);

/**
 * Relay addresses resolve only inside the app's relay transport, so native networking
 * (file uploads, downloads, AVKit) must be handed bytes or a local file instead.
 */
export const isRelayAssetUrl = (url: string): boolean => relayHostLabelOfUrl(url) !== null;

/** POSTs the bytes through the relay; resolves with the response status as file.upload does. */
export async function uploadBytesThroughRelay(input: {
  readonly url: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly contentType: string;
  readonly signal: AbortSignal;
}): Promise<{ readonly status: number }> {
  const response = await relayFetch(input.url, {
    method: "POST",
    headers: { "Content-Type": input.contentType },
    body: input.bytes,
    signal: input.signal,
  });
  return { status: response.status };
}

/** Downloads a relay address into `file`, replacing it; throws on a non-2xx response. */
export async function downloadThroughRelay(
  url: string,
  file: File,
  signal: AbortSignal,
): Promise<void> {
  const response = await relayFetch(url, { signal });
  if (!response.ok) {
    throw new Error(`The download failed (${response.status}).`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (signal.aborted) {
    // Hermes has no DOMException; this matches the relay transport's own abort error.
    throw Object.assign(new Error("The download was aborted."), { name: "AbortError" });
  }
  if (file.exists) file.delete();
  file.create();
  await file.write(bytes);
}

/**
 * Fetches a relay address for readers that stream the body. The relay answers with the whole
 * body, and React Native's Response has no stream, so the bytes are wrapped in one.
 */
export async function fetchThroughRelayAsStream(
  url: string,
  init: { readonly signal: AbortSignal; readonly headers?: Record<string, string> },
): Promise<Pick<Response, "ok" | "status" | "headers" | "body">> {
  const response = await relayFetch(url, init);
  const bytes = new Uint8Array(await response.arrayBuffer());
  return {
    ok: response.ok,
    status: response.status,
    headers: response.headers,
    body: new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) {
        if (bytes.length > 0) controller.enqueue(bytes);
        controller.close();
      },
    }),
  };
}

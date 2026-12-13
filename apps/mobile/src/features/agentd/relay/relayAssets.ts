import { relayHostLabelOfUrl } from "@t3tools/relay-session/route";
import type { File } from "expo-file-system";

// Loaded on use so modules that only check addresses keep the relay runtime out of their graph.
const relayFetch = async (...args: Parameters<typeof fetch>) =>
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
  if (signal.aborted) return;
  if (file.exists) file.delete();
  file.create();
  await file.write(bytes);
}

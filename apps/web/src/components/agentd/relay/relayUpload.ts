import { translatableError } from "@t3tools/client-runtime/errors";
import { fileAttachmentTooLargeMessage } from "@t3tools/client-runtime/state/attachments";
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts/chatAttachment";
import type { RelayRequestInit } from "@t3tools/relay-session/device";
import { getMessages, msg } from "gt-react";

import { relayFetch } from "./relayResources";

/**
 * POSTs a file to a relay address, which XMLHttpRequest cannot reach. It behaves as the direct
 * upload does: the time limit starts again whenever the host takes more of the file, so a slow
 * relay may take as long as it needs and an upload that stops moving still ends.
 */
export async function uploadBytesThroughRelay(input: {
  readonly url: string;
  readonly file: File;
  readonly mimeType: string;
  readonly stallTimeoutMs: number;
  readonly signal: AbortSignal;
  readonly onProgress: (progress: number) => void;
  readonly onTransportFailure: () => void;
}): Promise<void> {
  // The composer allows larger files only on a direct route, which can drop to the relay after.
  if (input.file.size > PROVIDER_SEND_TURN_MAX_FILE_BYTES) {
    const m = await getMessages();
    throw new Error(
      fileAttachmentTooLargeMessage(input.file.name, PROVIDER_SEND_TURN_MAX_FILE_BYTES, m),
    );
  }
  const stalled = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const restartTimer = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stalled.abort(), input.stallTimeoutMs);
  };
  restartTimer();
  let response: Response;
  try {
    const init: RequestInit & Pick<RelayRequestInit, "onUploadProgress"> = {
      method: "POST",
      headers: { "Content-Type": input.mimeType },
      // The relay carries bytes, not a File.
      body: await input.file.arrayBuffer(),
      signal: AbortSignal.any([input.signal, stalled.signal]),
      onUploadProgress: (sentBytes, totalBytes) => {
        restartTimer();
        input.onProgress(sentBytes / totalBytes);
      },
    };
    response = await relayFetch(input.url, init);
  } catch {
    if (input.signal.aborted) throw translatableError(msg("Upload cancelled"));
    input.onTransportFailure();
    throw translatableError(
      stalled.signal.aborted ? msg("Upload timed out") : msg("Upload failed"),
    );
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    throw translatableError(msg`Upload rejected (${{ status: response.status }})`);
  }
}

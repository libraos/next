import { useEffect, useRef, useState } from "react";

import type { AttachmentPreviewFile } from "../../../lib/attachmentDownload";
import { isRelayAssetUrl } from "./relayAssets";

const fileName = (url: string) => {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").at(-1) ?? "") || "file";
  } catch {
    return "file";
  }
};

/** A copy of a relay file downloaded through the relay, for native players that cannot reach it. */
export async function downloadRelayCopy(
  url: string,
  signal: AbortSignal,
  mimeType = "application/octet-stream",
): Promise<AttachmentPreviewFile | null> {
  const { downloadAttachmentForPreview } = await import("../../../lib/attachmentDownload");
  return downloadAttachmentForPreview({
    url,
    attachment: { name: fileName(url), mimeType },
    signal,
  });
}

/**
 * The URI a native player should open: `uri` itself, or for a relay address a local copy that
 * lives until the URI changes or the caller unmounts. Null while the copy downloads; a failed
 * download returns the relay address so the player's own error and retry show.
 */
export function useRelayFileCopy(uri: string | null): string | null {
  const relay = uri !== null && isRelayAssetUrl(uri);
  const [copy, setCopy] = useState<{ readonly from: string; readonly uri: string } | null>(null);
  const lease = useRef<AttachmentPreviewFile | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- downloads a relay file into a local copy a native player can open, and deletes it on cleanup
  useEffect(() => {
    if (!relay || uri === null) return;
    const controller = new AbortController();
    void downloadRelayCopy(uri, controller.signal).then(
      (file) => {
        if (file === null) return;
        if (controller.signal.aborted) return file.dispose();
        lease.current = file;
        setCopy({ from: uri, uri: file.uri });
      },
      () => {
        if (!controller.signal.aborted) setCopy({ from: uri, uri });
      },
    );
    return () => {
      controller.abort();
      lease.current?.dispose();
      lease.current = null;
    };
  }, [relay, uri]);
  if (!relay) return uri;
  return copy?.from === uri ? copy.uri : null;
}

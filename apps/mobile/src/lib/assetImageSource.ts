import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import {
  SOURCE_CONTROL_MEDIA_ASSET,
  type AssetResource,
  type EnvironmentId,
} from "@t3tools/contracts";
import type { ImageSource } from "expo-image";
import { useEffect, useState } from "react";

import { isRelayAssetUrl } from "../features/agentd/relay/relayAssets";
import { relayImageFile } from "../features/agentd/relay/relayImageCache";

/**
 * Signed URLs change on each mint and reconnect, so a URL-keyed cache misses every time.
 * Content that cannot change caches under its identity, and host files under the revision the
 * server read. Anything else stays keyed by URL.
 */
export function assetImageCacheKey(
  environmentId: EnvironmentId,
  resource: AssetResource,
  fileRevision?: string,
): string | undefined {
  switch (resource._tag) {
    case "attachment":
      return `t3-attachment:${JSON.stringify([environmentId, resource.attachmentId])}`;
    case SOURCE_CONTROL_MEDIA_ASSET: {
      const media = sourceControlClients.mediaUrl(resource.url);
      return media?.immutable
        ? `t3-media:${JSON.stringify([environmentId, media.fetchUrl])}`
        : undefined;
    }
    case "media-file":
    case "workspace-file":
    case "draft-workspace-file":
      return fileRevision === undefined
        ? undefined
        : `t3-file:${JSON.stringify([
            environmentId,
            resource._tag === "draft-workspace-file" ? resource.cwd : resource.threadId,
            resource.path,
            fileRevision,
          ])}`;
    // A tool can replace the image at its index, and nothing cheap identifies its bytes.
    default:
      return undefined;
  }
}

export function assetImageSource(
  environmentId: EnvironmentId,
  resource: AssetResource,
  uri: string,
  fileRevision?: string,
): ImageSource {
  const cacheKey = assetImageCacheKey(environmentId, resource, fileRevision);
  return cacheKey === undefined ? { uri } : { uri, cacheKey };
}

/**
 * The URI expo-image should load. It cannot resolve relay addresses, so a relay image loads from
 * a local copy downloaded through the relay (shared per `key`), and is null until that is ready.
 */
export function useLocalImageUri(uri: string | null, key: string | null): string | null {
  const relay = uri !== null && isRelayAssetUrl(uri);
  const cacheKey = key ?? uri;
  const [copy, setCopy] = useState<{ readonly key: string; readonly uri: string } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- downloads a relay image into a local file expo-image can open
  useEffect(() => {
    if (!relay || cacheKey === null || uri === null) return;
    let current = true;
    // A failed download hands expo-image the relay address so its error path asks for a new URL.
    void relayImageFile(cacheKey, uri).then(
      (file) => current && setCopy({ key: cacheKey, uri: file }),
      () => current && setCopy({ key: cacheKey, uri }),
    );
    return () => {
      current = false;
    };
  }, [relay, cacheKey, uri]);
  if (!relay) return uri;
  return copy?.key === cacheKey ? copy.uri : null;
}

/** assetImageSource for a URL that may not be minted yet, or a plain `{ uri }` without an environment. */
export function useAssetImageSource(
  environmentId: EnvironmentId | null,
  resource: AssetResource,
  uri: string | null,
  fileRevision?: string,
): ImageSource | null {
  const cacheKey = environmentId && assetImageCacheKey(environmentId, resource, fileRevision);
  const local = useLocalImageUri(uri, cacheKey ?? null);
  if (local === null || uri === null) return null;
  if (local !== uri || environmentId === null) return { uri: local };
  return assetImageSource(environmentId, resource, uri, fileRevision);
}

import { downloadThroughRelay } from "./relayAssets";

const DIRECTORY = "t3-relay-images";
const files = new Map<string, Promise<string>>();
let cleared = false;

// FNV-1a; the name only has to be stable for a key within this cache.
const fileName = (key: string): string => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${(hash >>> 0).toString(16).padStart(8, "0")}-${key.length}`;
};

async function download(key: string, url: string): Promise<string> {
  const { Directory, File, Paths } = await import("expo-file-system");
  const directory = new Directory(Paths.cache, DIRECTORY);
  // Signed URLs that key images by address change on every mint, so the cache lives for one launch.
  if (!cleared) {
    cleared = true;
    if (directory.exists) directory.delete();
  }
  directory.create({ idempotent: true, intermediates: true });
  const file = new File(directory, fileName(key));
  await downloadThroughRelay(url, file, new AbortController().signal);
  return file.uri;
}

/**
 * A local copy of a relay image for expo-image, which cannot resolve relay addresses. Copies are
 * shared per key (the image's identity when it has one) and a failed download is retried on the
 * next request.
 */
export function relayImageFile(key: string, url: string): Promise<string> {
  const existing = files.get(key);
  if (existing) return existing;
  const pending = download(key, url);
  files.set(key, pending);
  pending.catch(() => {
    if (files.get(key) === pending) files.delete(key);
  });
  return pending;
}

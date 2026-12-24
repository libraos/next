import type { AgentdFolderSyncStays } from "@t3tools/contracts";

import { staysHere } from "../../peer/handoff/HandoffGit.ts";

// Which names a folder and its copy may exchange. Both sides leave out by the same rules, and the
// computer applies them again to every name the workspace sends: those are untrusted.

type StaysReason = AgentdFolderSyncStays["reason"];

/**
 * A write in progress, or a folder that holds the file it replaces. Both are in the folder itself,
 * since a rename is atomic only on one disk.
 */
export const PARTIAL_PREFIX = ".libraos-saving-";
/** Where replaced files are kept for a while when the app's data is on another disk. */
export const KEPT_IN_FOLDER = `${PARTIAL_PREFIX}kept`;

const CREDENTIAL_NAMES = new Set([
  ".aws",
  ".azure",
  ".docker",
  ".git-credentials",
  ".gnupg",
  ".kube",
  ".netrc",
  ".npmrc",
  ".pgpass",
  ".pypirc",
  ".ssh",
  "_netrc",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  "id_rsa",
]);
// Not ".key": that is a Keynote presentation too.
const CREDENTIAL_ENDINGS = [".jks", ".kdbx", ".keystore", ".p12", ".pem", ".pfx", ".ppk"];

/** What nobody misses: lock files of open documents, and what a system keeps about a folder. */
const isJunk = (name: string) =>
  name.startsWith("~$") ||
  name.startsWith(".~lock.") ||
  name.startsWith(PARTIAL_PREFIX) ||
  name === ".ds_store" ||
  name === "thumbs.db" ||
  name === "desktop.ini";

/** Names Windows keeps for devices, with any ending. */
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³])(?:\.|$)/i;
const WINDOWS_REFUSED = /[\u0000-\u001f<>:"/\\|?*]/;

/** A name every system can hold as it is. */
export const isPortableName = (name: string) =>
  name !== "" &&
  name !== "." &&
  name !== ".." &&
  !WINDOWS_REFUSED.test(name) &&
  !WINDOWS_DEVICE.test(name) &&
  !name.endsWith(".") &&
  !name.endsWith(" ") &&
  // Broken UTF-16 changes on its way through JSON, so it would name another file.
  name.isWellFormed() &&
  Buffer.byteLength(name) <= 255;

/** Why one name of a path stays where it is: `null` for junk, which isn't worth a word. */
export function staysOfName(name: string): { readonly reason: StaysReason | null } | undefined {
  const lower = name.toLowerCase();
  if (isJunk(lower)) return { reason: null };
  if (lower === "node_modules") return { reason: "packages" };
  if (lower === ".git") return { reason: "git" };
  if (
    staysHere(lower) ||
    CREDENTIAL_NAMES.has(lower) ||
    CREDENTIAL_ENDINGS.some((ending) => lower.endsWith(ending))
  )
    return { reason: "credentials" };
  if (!isPortableName(name)) return { reason: "name" };
  return undefined;
}

/** Longer than any real path; it bounds what a workspace can make this computer walk. */
const MAX_PATH_BYTES = 1024;

/**
 * Whether a path from the other side may be used here: relative, inside the folder, and of names
 * that travel. It says nothing about links, which only the disk can tell.
 */
export const isSyncedPath = (path: string) =>
  Buffer.byteLength(path) <= MAX_PATH_BYTES &&
  path.split("/").every((name) => name !== "" && staysOfName(name) === undefined);

/** Every folder above a path, the outermost first. */
export function foldersAbove(path: string): ReadonlyArray<string> {
  const above: Array<string> = [];
  for (let at = path.indexOf("/"); at !== -1; at = path.indexOf("/", at + 1))
    above.push(path.slice(0, at));
  return above;
}

/** What a disk that ignores case, as on Windows and macOS, takes for the same name. */
export const foldCase = (path: string) => path.normalize("NFC").toLowerCase();

const FROM_CLOUD = "from Cloud";
/** An edit made here while its file was being replaced, whose place is taken by now. */
export const RECOVERED = "recovered";

/** "Plan.docx" as "Plan (from Cloud).docx", then "Plan (from Cloud 2).docx". */
export function besidePath(path: string, attempt: number, label = FROM_CLOUD): string {
  const slash = path.lastIndexOf("/") + 1;
  const name = path.slice(slash);
  const dot = name.lastIndexOf(".");
  // A name that is all ending, such as ".gitignore", has no ending.
  const ending = dot > 0 ? name.slice(dot) : "";
  const mark = ` (${label}${attempt === 1 ? "" : ` ${attempt}`})${ending}`;
  let stem = ending === "" ? name : name.slice(0, dot);
  while (Buffer.byteLength(stem + mark) > 255) stem = [...stem].slice(0, -1).join("");
  return `${path.slice(0, slash)}${stem}${mark}`;
}

/**
 * The files a program keeps beside a document while it is open: Word shortens the name, Excel and
 * PowerPoint don't, and LibreOffice has its own. On Windows the document is locked too.
 */
export const openDocumentMarks = (name: string): ReadonlyArray<string> => [
  `~$${name}`,
  `~$${name.slice(1)}`,
  `~$${name.slice(2)}`,
  `.~lock.${name}#`,
];

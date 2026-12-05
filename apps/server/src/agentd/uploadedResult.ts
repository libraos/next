import type { AgentdHandoffShowJson, AgentdTask } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

// A cloud job uploaded from a checkout comes back only as its branch in that checkout, never on
// origin: the base, Engine's commit of the person's uncommitted changes at upload, then the job's
// own commits. The job's work is what follows that commit, so the person's changes never count as
// the job's, in Pull to local or in its review.

const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
// Engine's subject for its commit of the uncommitted changes it uploads.
const UPLOAD_SUBJECT = /^Uncommitted changes on .+ for a cloud job$/;

export type GitRead = (
  args: ReadonlyArray<string>,
) => Effect.Effect<{ readonly ok: boolean; readonly stdout: string }>;

/** Where Engine says the task's branch comes back, and the commit its upload went up as. */
export function uploadedResult(
  show: AgentdHandoffShowJson,
): Pick<AgentdTask, "resultLocation" | "uploadedCommit"> {
  const head = show.body?.upload_head?.trim().toLowerCase() ?? "";
  const uploadedCommit = OBJECT_ID.test(head) ? head : null;
  const location = show.result_location?.trim();
  // An Engine that names no result location still records the upload in the task's body.
  const resultLocation =
    location === "checkout" || location === "origin"
      ? location
      : uploadedCommit === null
        ? null
        : "checkout";
  return {
    ...(resultLocation === null ? {} : { resultLocation }),
    ...(uploadedCommit === null ? {} : { uploadedCommit }),
  };
}

/**
 * The commit a branch's own work starts from: the upload's commit Engine recorded, else Engine's
 * commit of uploaded changes right after the branch's fork from HEAD, else that fork point.
 * uploaded: it starts after an upload. Null for a branch that shares no history with HEAD.
 */
export const workStart = Effect.fn("agentd.workStart")(function* (
  git: GitRead,
  tip: string,
  recorded: string | null | undefined,
) {
  if (
    recorded != null &&
    OBJECT_ID.test(recorded) &&
    (yield* git(["merge-base", "--is-ancestor", recorded, tip])).ok
  )
    return { commit: recorded, uploaded: true };
  const base = yield* git(["merge-base", "HEAD", tip]);
  const fork = base.stdout.trim();
  if (!base.ok || !OBJECT_ID.test(fork)) return null;
  const chain = yield* git(["rev-list", "--first-parent", "--reverse", tip, `^${fork}`]);
  const next = chain.ok ? (chain.stdout.split("\n", 1)[0]?.trim() ?? "") : "";
  if (OBJECT_ID.test(next)) {
    const subject = yield* git(["log", "-1", "--no-show-signature", "--format=%s", next, "--"]);
    if (subject.ok && UPLOAD_SUBJECT.test(subject.stdout.trim()))
      return { commit: next, uploaded: true };
  }
  return { commit: fork, uploaded: false };
});

const FAILED_PATCH = /^error: patch failed: (.+):\d+$/;
const FAILED_WRITE = /^error: unable to write file '(.+)' mode \d+: .+$/;
const FAILED_FILE =
  /^error: (.+): (?:patch does not apply|already exists in (?:index|working directory)|does not match index|wrong type|No such file or directory|does not exist in index)$/;

/**
 * The files `git apply` named as not applying, in the C locale. A file the patch creates is
 * missing from the index by nature, and Git says so before it adds it; that is no conflict.
 */
export function failedPaths(stderr: string, created: ReadonlyArray<string>): ReadonlyArray<string> {
  const paths = new Set<string>();
  for (const line of stderr.split(/\r?\n/)) {
    const patch = FAILED_PATCH.exec(line)?.[1] ?? FAILED_WRITE.exec(line)?.[1];
    if (patch !== undefined) {
      paths.add(patch);
      continue;
    }
    const file = FAILED_FILE.exec(line);
    if (file?.[1] === undefined) continue;
    if (line.endsWith(": does not exist in index") && created.includes(file[1])) continue;
    paths.add(file[1]);
  }
  return [...paths];
}

/**
 * `git diff --raw --no-abbrev --no-renames -z`: each path a patch changes, with its mode and blob
 * before, and its blob after, null where it has none. A working-tree apply leaves a submodule's
 * commit alone.
 */
export function patchChanges(output: string) {
  const fields = output.split("\0");
  const changes: Array<{
    readonly path: string;
    readonly mode: string;
    readonly before: string | null;
    readonly after: string | null;
    readonly submodule: boolean;
  }> = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const [oldMode, newMode, oldId, newId] = (fields[index] ?? "").slice(1).split(" ");
    const path = fields[index + 1] ?? "";
    if (path === "" || oldId === undefined || newId === undefined) continue;
    changes.push({
      path,
      mode: oldMode ?? "",
      before: oldMode === "000000" ? null : oldId,
      after: newMode === "000000" ? null : newId,
      submodule: oldMode === "160000" || newMode === "160000",
    });
  }
  return changes;
}

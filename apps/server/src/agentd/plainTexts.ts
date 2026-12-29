import type {
  CommitMessageGenerationInput,
  CommitMessageGenerationResult,
  PrContentGenerationInput,
  PrContentGenerationResult,
} from "@t3tools/provider-core/server/textGeneration";
import {
  sanitizeCommitSubject,
  sanitizePrTitle,
} from "@t3tools/provider-core/server/textGenerationUtils";

// The texts of a commit and a pull request that no model may write, from what Git says alone.

const VERBS: Readonly<Record<string, string>> = { A: "Add", D: "Delete", R: "Rename" };

/** The commit named by its files, from `git diff --name-status`. */
export function plainCommitMessage({
  stagedSummary,
  policy,
}: Pick<CommitMessageGenerationInput, "stagedSummary" | "policy">): CommitMessageGenerationResult {
  const files = stagedSummary.split("\n").flatMap((line) => {
    const [status = "", ...paths] = line.trimEnd().split("\t");
    const path = paths.at(-1);
    return path === undefined ? [] : [{ verb: VERBS[status.charAt(0)] ?? "Update", path }];
  });
  const [first] = files;
  // Cut short, the list doesn't say how many there are.
  const known = first !== undefined && !stagedSummary.includes("[truncated]");
  const verb = files.every((file) => file.verb === first?.verb) ? first?.verb : "Update";
  const what =
    files.length === 1
      ? first!.path.slice(first!.path.lastIndexOf("/") + 1)
      : `${files.length} files`;
  const subject = known ? `${verb} ${what}` : "";
  const safe = sanitizeCommitSubject(subject);
  return {
    subject:
      policy?.kind === "conventional_commits"
        ? `chore: ${safe.charAt(0).toLowerCase()}${safe.slice(1)}`
        : safe,
    body: "",
  };
}

/** The pull request named by its first commit, with the others listed, from `git log --oneline`. */
export function plainPullRequest({
  commitSummary,
}: Pick<PrContentGenerationInput, "commitSummary">): PrContentGenerationResult {
  const subjects = commitSummary
    .split("\n")
    .flatMap((line) => /^[0-9a-f]{4,64} (.+)$/.exec(line.trim())?.[1] ?? [])
    .reverse();
  return {
    title: sanitizePrTitle(subjects[0] ?? ""),
    body: subjects.length < 2 ? "" : subjects.map((subject) => `- ${subject}`).join("\n"),
  };
}

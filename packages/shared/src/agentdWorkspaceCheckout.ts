/** What the checkout script says when its folder holds anything but the repository asked for. */
export const OTHER_REPOSITORY = "libraos-next: another repository is there";

/** Where a workspace keeps OWNER/REPO, below its home folder. */
export const workspaceCheckoutDir = (repo: string) => `src/${repo.slice(repo.indexOf("/") + 1)}`;

/**
 * Run or pasted in a workspace's home folder, so it never exits the shell. `repo` reaches that
 * shell: only an `AgentdGitHubRepository`. `workspace setup --repo` and not `repo add`, which left
 * Start and PR delivery refused.
 */
export function workspaceCheckoutScript(repo: string, clone = `gh repo clone ${repo}`): string {
  const dir = workspaceCheckoutDir(repo);
  // --git-dir, as -C takes a parent folder's repository; --local, as ~/.gitconfig can name an origin
  // too. get-url is the address Git uses, after any insteadOf.
  const git = `git --git-dir=${dir}/.git`;
  // A name before the host has no ?, # or \, which would end the host there; in the form without a
  // scheme no colon either.
  const host = "(ssh\\.)?github\\.com";
  const url = `(https?|ssh|git)://([[:alnum:]._~%:+-]+@)?${host}(:[0-9]+)?/`;
  const scp = `([[:alnum:]._-]+@)?${host}:/?`;
  const isIt = `{ ${git} config --local --get remote.origin.url >/dev/null && ${git} remote get-url origin; } 2>/dev/null | grep -Eiq '^(${url}|${scp})${repo.replaceAll(".", "\\.")}(\\.git)?/?$'`;
  return `if test -d ${dir}; then ${isIt} || { echo '${OTHER_REPOSITORY}' >&2; false; }; else ${clone} ${dir}; fi && libraos-engine workspace setup --repo ${dir}`;
}

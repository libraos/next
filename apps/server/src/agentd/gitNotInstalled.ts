import * as PlatformError from "effect/PlatformError";

// The spawner checks cwd with fs.access first, so NotFound from spawn itself means no git executable.
export const isGitExecutableMissing = (cause: unknown) =>
  PlatformError.isPlatformError(cause) &&
  cause.reason._tag === "NotFound" &&
  cause.reason.method === "spawn";

/** What a Git feature says when Git is not installed, with the platform's install command. */
export function gitNotInstalledDetail(platform: NodeJS.Platform): string {
  switch (platform) {
    case "win32":
      return "Git is not installed. Install it with `winget install --id Git.Git`, then try again.";
    case "darwin":
      return "Git is not installed. Install it with `xcode-select --install`, then try again.";
    default:
      return "Git is not installed. Install the git package from your distribution, for example `sudo apt install git` or `sudo dnf install git`, then try again.";
  }
}

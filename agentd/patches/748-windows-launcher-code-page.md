# 748: The Windows launcher runs from any home folder

`cmd.exe` reads a `.cmd` in the console's code page and expands `%` even inside quotes, so `libraos.cmd` did not run when the home folder had letters outside ASCII or a `%`.

A `%` is now written as `%%`. For a path outside ASCII, the launcher switches the console to UTF-8 only while it reads the path into a variable, then puts the code page back before it starts the CLI. A path in ASCII keeps the two-line launcher. `scripts/install.ps1` and `windowsLauncherScript` write the same text, and both know the earlier text as their own, so an install or update replaces it.

Limit: a program that starts the launcher with no console at all (`DETACHED_PROCESS`) has no code page to switch, so a path outside ASCII still fails there. A hidden console works.

CI has no Windows test job. The Windows cases in `scripts/install.test.ts` run only on a Windows machine.

## Upstream files changed

- `apps/server/src/cloud/pinnedRuntime.ts`: writes the launcher text above and reads its path back.
- `apps/server/src/cli/install.ts`: no longer refuses a home with `%` or letters outside ASCII.
- `apps/server/src/cli/install.test.ts`: installs over such launchers, and leaves an edited one alone.
- `scripts/install.ps1`: the same launcher text and the same reading.
- `scripts/install.test.ts`: on Windows, runs the launcher under four code pages, and the other three names.

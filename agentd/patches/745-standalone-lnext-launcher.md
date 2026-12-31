# 745: The standalone install sets up libraos

The install scripts and the `install` command wrote only `t3`, so the documented commands failed on a host without the desktop app. They now write one managed launcher, `libraos`, treated as upstream treats `t3`: it is the only one that names a version, the only one in `runtime/launchers`, and the only one an update rewrites. If another `libraos` is there, a fresh install stops and names `T3CODE_INSTALL_BIN_DIR`.

`lnext`, `libraos-next` and `t3` are links to it: a symlink with the text `libraos`, or on Windows a `.cmd` with one fixed text that runs `libraos.cmd` beside it. A link goes only into an empty spot and is ours only when it is exactly that link. Anything else is a person's own: named in the output, never read through, written or removed.

A `t3` an older install managed becomes such a link on the next install, update or service update. An update started by an older version still moves only `t3`; the next `t3 update` or `t3 install` adds the rest.

If something else holds `libraos`, such as the desktop app, an install that has its own `t3` keeps it as the managed launcher: the update rewrites only `t3` and says so. Once `libraos` is free, the next install or update moves to the layout above. The desktop app's own `t3` does not count as such an install.

The archive's inner executable stays `t3`, and the scripts still read the `T3CODE_*` variables. `agentd-next` is not added: only the desktop app ever installed it.

## Upstream files changed

- `scripts/install.sh`: the launcher and its links, recorded first on a line of its own; our name in every message, no T3 logo.
- `scripts/install.ps1`: the same for the `.cmd` files, each published whole and never written through a link.
- `scripts/install.test.ts`: fresh install, upgrade from only `t3`, a person's own names, a taken `libraos` with and without an older `t3`, the record.
- `apps/server/src/cloud/pinnedRuntime.ts`: which launcher is ours, finding launchers, and setting up the launcher and its links; messages.
- `apps/server/src/cloud/pinnedRuntime.test.ts`: the reworded message, the record without blank lines.
- `apps/server/src/cloud/serviceLauncherClient.ts`: a service update uses the shared finding and setup; messages.
- `apps/server/src/cloud/serviceLauncherClient.test.ts`: a service update from only `t3`, also with `libraos` taken; a person's own names.
- `apps/server/src/cloud/selfUpdate.ts`: messages name LibraOS Next instead of `t3@version`.
- `apps/server/src/cloud/selfUpdate.test.ts`: the reworded messages.
- `apps/server/src/cloud/servicePreflight.ts`: messages name LibraOS Next instead of `t3@version`.
- `apps/server/src/cloud/servicePreflight.test.ts`: the reworded messages.
- `apps/server/src/cli/install.ts`: uses the shared setup, reports skipped names, and names the launcher in full when the bare name may run something else; messages.
- `apps/server/src/cli/install.test.ts`: the same cases as the install script, on Linux and Windows paths.
- `apps/server/src/cli/update.ts`: uses the shared finding and setup, also when already up to date; the restart hint names the home; messages.
- `apps/server/src/cli/update.test.ts`: the upgrade from only `t3`, a person's own names, a taken `libraos`, the hints.
- `apps/server/src/cli/uninstall.ts`: removes the launcher and only the exact links beside it; messages.
- `apps/server/src/cli/uninstall.test.ts`: what it removes and what it leaves.
- `packages/shared/src/desktopIdentity.ts`: the desktop app also installs `libraos`.
- `apps/desktop/src/app/DesktopCliCommand.test.ts`: that name.
- `docs/user/install.md`: the install script, its command names, and upgrading an older install.

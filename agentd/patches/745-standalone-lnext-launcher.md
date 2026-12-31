# 745: The standalone install sets up lnext

The install scripts and `lnext install` wrote only `t3`, so the documented `lnext` commands failed on a host without the desktop app. They now write `lnext`, `libraos-next` and `t3`, all running the same executable, and `lnext update` adds the names an older install lacks. A file under one of these names that the install did not write is left alone and named; the install fails only when no name could be set up. Messages say LibraOS Next and `lnext`. The archive's inner executable stays `t3`, and the scripts still read the `T3CODE_*` variables.

`agentd-next` is not added: only the desktop app ever installed it.

## Upstream files changed

- `scripts/install.sh`: three launchers in a loop, skipped names reported, our name in every message, no T3 logo.
- `scripts/install.ps1`: the same for the `.cmd` shims.
- `scripts/install.test.ts`: fresh install, upgrade from only `t3`, skipped names, and no "T3 Code" in the output.
- `apps/server/src/cloud/pinnedRuntime.ts`: the list of names; launcher lookup and pruning search all of them.
- `apps/server/src/cloud/serviceLauncherClient.ts`: a service update moves all of them.
- `apps/server/src/cloud/serviceLauncherClient.test.ts`: every name moves on a service update.
- `apps/server/src/cli/install.ts`: writes all the names, reports skipped ones; messages.
- `apps/server/src/cli/install.test.ts`: the added and skipped names.
- `apps/server/src/cli/update.ts`: adds the missing names beside the launcher it moves; messages.
- `apps/server/src/cli/update.test.ts`: the same, on Linux and Windows paths.
- `apps/server/src/cli/uninstall.ts`: finds all the names; messages.
- `apps/server/src/cli/uninstall.test.ts`: removes the owned names, keeps a foreign one.
- `docs/user/install.md`: the install script exists, and which names it writes.

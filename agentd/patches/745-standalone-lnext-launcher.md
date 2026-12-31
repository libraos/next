# 745: The standalone install sets up lnext

The install scripts and `lnext install` wrote only `t3`, so the documented `lnext` commands failed on a host without the desktop app. They now write `lnext`, `libraos-next` and `t3`, all running the same executable, and `lnext update` adds the names an older install lacks. A file under one of these names that the install did not write is left alone and named; the install fails only when no name could be set up. Messages say LibraOS Next and `lnext`. The archive's inner executable stays `t3`, and the scripts still read the `T3CODE_*` variables.

The install records every `lnext` and `libraos-next` it writes, before writing any, and never writes them as links. Install, update, uninstall and the service update treat an unrecorded one, or a link, as a person's own. Only the historical `t3` is still searched for. On Windows no name is written through a link.

An update started by an older `t3 update` runs the new version's `__service-preflight`, which adds the missing names. A service update adds them once its trial is committed.

`agentd-next` is not added: only the desktop app ever installed it.

## Upstream files changed

- `scripts/install.sh`: three launchers, recorded first; skipped names and a partial run reported; our name in every message, no T3 logo.
- `scripts/install.ps1`: the same for the `.cmd` shims, never written through a link.
- `scripts/install.test.ts`: fresh install, upgrade from only `t3`, skipped names, a person's own names, a run that stops partway, and no "T3 Code" in the output.
- `apps/server/src/cloud/pinnedRuntime.ts`: the list of names, the one ownership rule, the launcher writer, and adding missing names; messages.
- `apps/server/src/cloud/serviceLauncherClient.ts`: a service update moves the owned names and adds missing ones; messages.
- `apps/server/src/cloud/serviceLauncherClient.test.ts`: owned names move, missing ones are added, a person's own stay.
- `apps/server/src/cloud/pinnedRuntime.test.ts`: the reworded message.
- `apps/server/src/cloud/selfUpdate.ts`: messages name LibraOS Next instead of `t3@version`.
- `apps/server/src/cloud/selfUpdate.test.ts`: the reworded messages.
- `apps/server/src/cloud/servicePreflight.ts`: messages name LibraOS Next instead of `t3@version`.
- `apps/server/src/cloud/servicePreflight.test.ts`: the reworded messages.
- `apps/server/src/cli/servicePreflight.ts`: adds the missing names for an older updater.
- `apps/server/src/cli/install.ts`: records and writes all the names, reports skipped ones and a partial run, and picks the command to suggest; messages.
- `apps/server/src/cli/install.test.ts`: the added and skipped names, a person's own names, a partial run.
- `apps/server/src/cli/update.ts`: adds the missing names beside the launcher it moves and suggests one that runs this install; messages.
- `apps/server/src/cli/update.test.ts`: the same on Linux and Windows paths, the real update output, and an older updater's check.
- `apps/server/src/cli/uninstall.ts`: removes the added names only when recorded; messages.
- `apps/server/src/cli/uninstall.test.ts`: removes the owned names, keeps a foreign one.
- `docs/user/install.md`: the install script exists, which names it writes, and what to run when `lnext` is missing after an update.

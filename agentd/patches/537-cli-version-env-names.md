# 537: `--version` and help name LibraOS Next

`lnext --version` (and every other name of the command) printed `t3 v<version>` from the fast path that skips Effect's CLI, while Effect's own `--version` already printed `lnext v<version>`. Both now print `lnext v<version>`. Help named `T3CODE_HOME`, `T3CODE_LAN` and `T3CODE_LOG_WS_EVENTS` as the flags' variables; it now names the `LIBRAOS_NEXT_` spellings, which the server already reads first (1038), and the root help says the `T3CODE_*` names still work.

The SSH runner reuses a remote host's `t3` only when its version line matches exactly, so it accepts both `lnext v<version>` and the older `t3 v<version>`.

## Files

- `agentd/patches/537-cli-version-env-names.md` — this file. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/binCli.test.ts` — `--version` prints `lnext v…` on the fast path and through Effect; help names `LIBRAOS_NEXT_HOME` and `LIBRAOS_NEXT_LAN`, no `T3CODE_` variable. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/binCli.ts` — root help says variables are `LIBRAOS_NEXT_*` and the `T3CODE_*` names still work. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/cli/config.ts` — `--base-dir`, `--lan` and `--log-websocket-events` name their `LIBRAOS_NEXT_` variables. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/cliVersion.ts` — the fast `--version` prints `lnext`, as Effect's does.
- `docs/user/diagnostics.md` — `LIBRAOS_NEXT_HOME` beside `--base-dir`.
- `packages/ssh/src/tunnel.test.ts` — a host printing `lnext v…` or `t3 v…` is reused; another name is not. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/ssh/src/tunnel.ts` — the runner accepts `lnext v<version>` as well as `t3 v<version>`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

## Round 2: `service.env` and messages

`service.env` passes every variable to the server, which copies `LIBRAOS_NEXT_<NAME>` over `T3CODE_<NAME>`, but the rest of the CLI read only the old names there. So `LIBRAOS_NEXT_HOME` slipped past the launcher's guard on the home, `lnext up` and `lnext status` ignored `LIBRAOS_NEXT_LAN` and `LIBRAOS_NEXT_HOST`, and a choice written as `T3CODE_LAN` lost to a `LIBRAOS_NEXT_LAN` already in the file. They now read the new name first and write to whichever spelling the file uses; messages name the variable that is set.

- `apps/server/src/agentd/commandEnvAliases.ts` — `legacyEnvName`, `readCommandEnv` and `commandEnvEntries` for files the server has not started on.
- `apps/server/src/cli/service.test.ts` — a new service keeps a `LIBRAOS_NEXT_HOST` and adds no `T3CODE_LAN`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/cli/service.ts` — reads and writes `service.env` settings under either name. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/cli/up.test.ts` — `lnext up --lan` keeps the `LIBRAOS_NEXT_LAN` spelling; `lnext status` shows a `LIBRAOS_NEXT_HOST` override. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/cli/up.ts` — reads `LIBRAOS_NEXT_LAN`/`HOST` first and names the variable that overrides the choice. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/project/ManagedProjectFolders.ts` — names `LIBRAOS_NEXT_HOME`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/serviceLauncher.test.ts` — `LIBRAOS_NEXT_HOME` in `service.env` is ignored, as `T3CODE_HOME` is. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/serviceLauncher.ts` — the managed-name guard covers the `LIBRAOS_NEXT_` spellings; its missing-home error names `LIBRAOS_NEXT_HOME`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/background-service.md` — the `LIBRAOS_NEXT_` names in `service.env`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

## Round 3: desktop and user docs

The server copied `LIBRAOS_NEXT_<NAME>` over `T3CODE_<NAME>` at startup, but the desktop shell did not: its own settings (port, OTLP endpoints, auto-update switch, release mirror) and the values it reads from the shell profile or Windows user environment (`T3CODE_TELEMETRY_ENABLED`, `T3CODE_FEATURE_FLAGS`, `T3CODE_GITHUB_APP_CLIENT_ID`, `T3CODE_RELEASE_BASE_URL`) went by the old names only. The desktop now applies the same alias to its own environment at startup and to what the profile probe returns. A provider instance's own environment is not aliased, so its readiness-timeout override reads both spellings. User docs name the `LIBRAOS_NEXT_` spellings.

- `apps/desktop/src/main.ts` — applies the alias to the desktop's environment before any config read. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/desktop/src/shell/DesktopShellEnvironment.ts` — probes the profile for the `LIBRAOS_NEXT_` spellings of the settings it carries and lets them win. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/desktop/src/shell/DesktopShellEnvironment.test.ts` — a profile's `LIBRAOS_NEXT_TELEMETRY_ENABLED` wins over `T3CODE_TELEMETRY_ENABLED` on macOS and Windows. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/desktop/src/agentd/commandEnvAliases.ts` — the desktop's copy of the server's alias rule (ours); it stays out of `packages/shared` because a change there re-runs nearly every test.
- `packages/provider-core/src/server/snapshotProbe.ts`, `packages/provider-core/src/server/snapshotProbe.test.ts` — `LIBRAOS_NEXT_<PROVIDER>_PROBE_TIMEOUT_MS` before the `T3CODE_` name.
- `docs/user/{install,outside-agents,portable-handoffs,providers-codex,remote-access,source-control,telemetry,terminal,updating,usage,workflows}.md` — the `LIBRAOS_NEXT_` names; install and telemetry say the `T3CODE_` names still work.

## Round 4: WSL home and the auto-update message

The WSL probe passed on a distro profile's `T3CODE_HOME` but not its `LIBRAOS_NEXT_HOME`, so a home set under the new name was dropped and the server fell back to `~/.t3`. It now prints `LIBRAOS_NEXT_HOME` first, as the server reads it. The desktop's "updates are disabled" message names `LIBRAOS_NEXT_DISABLE_AUTO_UPDATE`, which the desktop has honoured since round 3.

- `apps/desktop/src/wsl/DesktopWslEnvironment.ts` — the probe's home line reads `LIBRAOS_NEXT_HOME` before `T3CODE_HOME`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/desktop/src/wsl/DesktopWslEnvironment.test.ts` — a profile's `LIBRAOS_NEXT_HOME` wins; `T3CODE_HOME` alone still works. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/desktop/src/updates/DesktopUpdates.ts` — the disabled message names `LIBRAOS_NEXT_DISABLE_AUTO_UPDATE` (or the old name). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/desktop/src/updates/DesktopUpdates.test.ts` — the message names the new variable. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/internals/08_product-analytics.md` — `LIBRAOS_NEXT_TELEMETRY_ENABLED` beside the old name.

## Round 5: the desktop's home-owner message

When another server holds the desktop's home, the message said to "set a separate T3CODE_HOME". It names `LIBRAOS_NEXT_HOME` now; each locale keeps its translation, carried to the new catalog keys with the variable name replaced.

- `apps/desktop/src/backend/DesktopHomeOwner.ts` — the five owner messages name `LIBRAOS_NEXT_HOME`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/desktop/src/backend/DesktopHomeOwner.test.ts` — every owner message names `LIBRAOS_NEXT_HOME` and not `T3CODE_HOME`. This file matches upstream in [the December 20 sync](sync-2026-12-20.md).
- `apps/desktop/src/i18n/translations/*.json` — the new keys, translations carried over. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

## Round 5: server messages

Three server messages still told people to set a `T3CODE_` variable. They name the `LIBRAOS_NEXT_` spelling now, which the server reads first; the old name keeps working. `lnext up` and `service install` still write `T3CODE_LAN` to a new `service.env`, so a server older than 0.3.0, which reads only the old name, still honours the file after a downgrade.

- `apps/server/src/policy/managedLimits.ts`, `apps/server/src/policy/managedLimits.test.ts` — "set `LIBRAOS_NEXT_HOST=127.0.0.1` in its service.env".
- `apps/server/src/cli/automaticPort.ts` — "set `LIBRAOS_NEXT_PORT`".
- `apps/server/src/preview/PreviewBrowserHost.ts`, `apps/server/src/preview/PreviewBrowserHost.test.ts` — the root sandbox message names `LIBRAOS_NEXT_SERVER_BROWSER_SANDBOX`.
- `docs/user/background-service.md` — the `service.env` example uses the `LIBRAOS_NEXT_` names. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

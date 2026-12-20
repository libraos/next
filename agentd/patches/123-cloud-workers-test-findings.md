# 123 Cloud Workers test findings

Ten findings from testing 0.1.10-agentd.7 on macOS. Our own files carry most of it (`apps/server/src/agentd/`, `apps/web/src/components/agentd/`). agentd's services that run a missing agentd or the old AgentD Desktop's are only detected and named on the AgentD page; nothing moves them on its own. Its Repair button, after the user confirms what changes, runs the app's agentd's own `install` (and `dash install` for a Linux dash), never writing plists, units or tasks. Repair isn't offered when that agentd is in an AppImage mount with no installed copy, or when install would also move a service on the user's own working agentd. The key file prefix check reads the first 4 KiB and returns only the provider's name, or none when the bytes can't tell, and Start names the wrong provider only to a connection with filesystem read; agentd-core#978 moves it into agentd, and its answer replaces this one then. agentd has no writable `cloud.anthropic_key_file` / `cloud.openai_key_file`, so the last submitted BYOK paths are kept in app settings, merged at each settings write.

- `packages/contracts/src/agentd.ts` — Append the key file check, the quoted `chmod 600` command it suggests, the services problem on status (with a Linux watchdog whose timer systemd hasn't enabled or started), the scope a Repair was confirmed for and its result, `unreachable` and `checkoutUnknown` on cloud setup, `privateFile` and `wrongKeyFile` on refusals, and `earlier` on a Start that found an earlier cloud submission's task.
- `packages/contracts/src/rpc.ts` — Append the key file check and fix RPCs and the services Repair RPC. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/clientRpcPermissions.ts` — Give making a key file private the environment maintain scope: it reaches host files outside the workspaces that filesystem write covers. Repairing agentd's services gets the same scope: it rewrites host services. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/settings.ts` — Append the remembered BYOK key file paths per environment, each with when it was saved. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/client-runtime/src/state/agentd.ts` — Append the key file check query, fix command and services Repair command.
- `apps/server/src/auth/RpcAuthorization.ts` — Give the key file check the filesystem read scope, as browsing files has. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/auth/RpcAuthorization.test.ts` — Check both key file scopes and the Repair scope. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts` — Append the two key file RPCs and Repair to the AgentD group. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts` — Append the thin key file check, fix and Repair handlers; Start's wrong-provider error, and a shared credential file it didn't enter, are made generic for a connection without filesystem read. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/clientPersistenceStorage.ts` — Keep the newer of stored and incoming BYOK key path per provider on write, so a tab saving an old snapshot can't erase or restore one.
- `apps/desktop/src/settings/DesktopClientSettings.ts` — Serialize writes and keep the newer of stored and incoming BYOK key path per provider, so a window saving an old snapshot can't erase or restore one. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/desktop/src/settings/DesktopClientSettings.test.ts` — Check two windows' concurrent saves keep both paths, and an old snapshot's save keeps a replaced path.
- `apps/web/src/lib/agentdState.ts` — Append the key file check hook, fix command and Repair command.
- `apps/web/src/components/chat/useComposerMenuItems.ts` — Show Hand to a worker as `/hand-to-worker`, like every other built-in command, from our `handToWorkerSlashItem`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/composer-logic.test.ts` — Check that `/hand` finds the item the menu shows. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/de.json` — Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/en.json` — Add the new strings (source catalog). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/es.json` — Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/fr.json` — Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ja.json` — Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ko.json` — Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pt-BR.json` — Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ru.json` — Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/sv.json` — Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/zh.json` — Add the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Findings 11 and 12, plan setup: a pasted Claude setup-token is saved by the server to a new `~/.config/libraos/claude-setup-token-<random>` file each time (chmod 600, or on Windows icacls dropping inheritance before the token goes in; the file agentd read before is removed only once agentd takes the new one, and only if the app saved it) and agentd is pointed at it with `config set cloud.claude_token_file`; Codex's own auth.json (`$CODEX_HOME`, else `~/.codex`) is only found, never opened, and set with `config set cloud.codex_auth_file`. agentd checks either file before it points at it. The caller never names a path.

- `packages/contracts/src/agentd.ts` — Append `planSetup` and `codexSignIn` to the subscription, and the plan setup input and result.
- `packages/contracts/src/rpc.ts` — Append the plan setup RPC.
- `packages/contracts/src/clientRpcPermissions.ts` — Give plan setup the environment maintain scope: it writes a credential file on the host and agentd's config.
- `packages/client-runtime/src/state/agentd.ts` — Append the plan setup command.
- `apps/server/src/auth/RpcAuthorization.test.ts` — Check the plan setup scope.
- `apps/server/src/observability/RpcInstrumentation.ts` — Append plan setup to the AgentD group.
- `apps/server/src/ws.ts` — Append the thin plan setup handler.
- `apps/web/src/lib/agentdState.ts` — Append the plan setup command.
- `apps/web/src/i18n/translations/*.json` — Add the new strings (`gt generate` also reordered some keys).

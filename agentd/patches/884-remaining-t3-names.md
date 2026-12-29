# 884: The last T3 names people see

After the Next mark replaced the T3 mark in the widget (#883), five text leftovers still named upstream.

## Renamed

- **Read aloud.** The iOS lock screen and Now Playing title is LibraOS Next.
- **Saved media on Android.** The "Saved to …" toast names `Pictures/LibraOS Next` or `Movies/LibraOS Next`, from one helper next to `saveToMediaLibrary`. The native module already saved there since #1038, so the toast pointed to a folder that did not exist.
- **Desktop custom frontend page.** The notice says LibraOS’s liability is limited and links https://libraos.com/terms. The upstream guide link is gone: we have no such page. Its allowlist entry in `agentd/upstream-names.allow.json` is removed.
- **Stack rebase commits.** The committer email is `noreply@libraos.com`.
- **Server updates.** The update toast and the update outcome errors say "LibraOS Next 1.2.3" where they said "t3@1.2.3". The copyable `npm install … t3@…` command is a real command and stays.

The web, mobile and desktop catalogs were regenerated. Each changed message has a new key, and every locale's translation was carried over with the brand replaced (6 web, 5 mobile, 1 desktop). The web regeneration also reorders keys from earlier Teams changes; no other message changed.

## Kept

The compatibility names (`t3.json`, the `t3` command alias, the `t3code` MCP server name (changed later, see `mcp-server-name-in-setup.md`), managed policy paths, the GNOME extension uuid), the `t3` command in "restart t3" update hints, T3 Chat relay text, `apps/mobile-nitro`, the marketing site, docs and the Codex originator. The owner left these for now (12-17).

## Files

- `apps/desktop/src/window/DesktopFrontendPages.ts` — LibraOS’s liability, libraos.com terms, no upstream guide link or its styles.
- `apps/desktop/src/window/DesktopFrontendPicker.ts` — only the terms link opens in the browser.
- `apps/mobile/src/features/read-aloud/playback.ts` — Now Playing title LibraOS Next. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/threads/useFileChipShare.ts` — toast folder from `androidMediaLibraryFolder`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/lib/mediaActions.test.ts` — the module mock provides `androidMediaLibraryFolder`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/lib/saveToMediaLibrary.ts` — `androidMediaLibraryFolder` names the LibraOS Next folders.
- `apps/mobile/src/state/mediaActions.ts` — toast folder from `androidMediaLibraryFolder`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/ServerUpdateAction.tsx` — "Reconnected on LibraOS Next <version>". See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/client-runtime/src/state/server.ts` — update outcome errors name LibraOS Next <version>. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/source-control-github/src/server/githubStackRebase.ts` — committer email `noreply@libraos.com`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/{web,mobile,desktop}/src/i18n/translations/*.json` — regenerated, translations carried over.

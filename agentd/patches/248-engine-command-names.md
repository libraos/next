# The app shows `libraos-engine`, and the engine's kept names are documented (libraos/next#248)

LibraOS Engine's command is `libraos-engine`; `libraos-core` and `agentd` are other names of the
same binary, which the Engine installer places beside it. `engine-rename.md` renamed the engine in
the app's text but kept `libraos-core` in commands. This patch finishes that:

- **Commands.** Every command the app shows or lets you copy says `libraos-engine` (`init`,
  `install`, `dash install`, `upgrade`, `connect`, `config set`, `cloud setup`,
  `cloud disconnect --delete`, `approval answer`, `handoff unpark`), in web, mobile and the
  server's errors. The web catalogs were regenerated; each locale's translation of the 32 changed
  strings was carried over to its new key with only the command changed (all 32 in all 10 locales).
  Mobile passes the command as a value, so its catalog did not change.
- **Desktop install.** The app now installs the bundled engine as `libraos-engine` beside `agentd`
  on macOS and Linux too (Windows did since #317), so the commands it shows run in a terminal
  without the Engine installer. Same rules as `agentd`: never over a newer or unreadable binary,
  and not at all when the folder's `agentd` is the user's own. New: a link at `libraos-engine` is
  never replaced, on any system.
- **Docs.** `docs/user/install.md` lists the names that keep the old spelling (the `libraos-core`
  and `agentd` commands, the `agentd` MCP server id and `mcp__agentd__*` tools, `~/.config/agentd`
  and `~/.local/share/agentd`, the `console.libraos.com/agentd/install.sh` installer, `AGENTD_*`
  and the `agentd-*` services), and says nothing needs to change. `agentd/design/next-agentd-names.md`
  and `agentd/UPSTREAM.md` say LibraOS Engine.

Kept: lookups of the engine on PATH and in the bundle still try `libraos-engine`, `libraos-core`
and `agentd`; the build still bundles `libraos-core-*` (no Engine release publishes
`libraos-engine-*` assets yet); test fixtures that record what an Engine printed keep its words.

## Files outside our folders

- `apps/desktop/src/backend/agentdInstall.ts`: places `libraos-engine` on every system, never over a link.
- `apps/desktop/src/backend/agentdBinary.ts`: comment on `engineBinaryName`.
- `apps/desktop/src/backend/agentdInstall.test.ts`: macOS/Linux, another program and link cases.
- `apps/server/src/gateway/LibraosGateway.ts`: suggested commands say `libraos-engine`.
- `apps/server/src/gateway/LibraosGateway.test.ts`: follows.
- `apps/mobile/src/features/engine/hostedKnowledge.ts`, `workspaces.ts` and their tests: suggested commands.
- `apps/web/src/i18n/translations/*.json`: regenerated, translations carried over. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/install.md`: the command and the earlier names section.
- `docs/user/welcome-page.md`, `docs/user/workers.md`: commands say `libraos-engine`.

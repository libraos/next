# Tests that fail when an upstream sync drops our changes

The 2026-12-20 sync lost four of our changes without a failing check (core#2142, core#2168, next#655): upstream rewrote the code around them and types still passed. These tests each fail when one such change is removed. Ours alone: `apps/server/src/agentd/serverWiring.test.ts`, `apps/desktop/src/agentd/startupWiring.test.ts`, `apps/server/src/agentd/relay/relayPairingHttp.test.ts`, `apps/server/src/provider/Drivers/ClaudeDriver.test.ts`.

- `apps/server/src/provider/Drivers/CodexDriver.test.ts` — A gateway's shipped Codex is unpacked, explained while it is, and not offered an update; an older Gateway Codex lists only what its key serves.
- `apps/server/src/provider/providerInstallation.test.ts` — A gateway's Codex installs the one the app ships.
- `apps/server/src/provider/Drivers/AntigravityDriver.test.ts` — A custom gateway's Antigravity lists that gateway's models.
- `packages/provider-opencode/src/server/driver.test.ts` — The machine's own Gateway provider lists only the key's models.
- `apps/server/src/peer/PeerLinks.test.ts` — Unlinking has the relay drop the link's keys.
- `apps/server/src/cli/app.test.ts` — Set the home through `LIBRAOS_NEXT_HOME`, the name we read first.
- `apps/server/src/cli/config.test.ts` — Same.
- `apps/desktop/src/app/DesktopConnectionCatalogStore.test.ts` — Same.
- `apps/desktop/src/app/DesktopEarlyElectronStartup.test.ts` — Same.
- `apps/mobile/app.config.test.ts` — A store build carries the desktop release's version; the 2026-12-20 sync put upstream's app version back.
- `scripts/mobile-release-check.test.ts` — The release check names `t3 pair` in a bundle; the 2026-12-20 sync put upstream's command back on the phone's pairing screen.

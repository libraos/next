# 601 — Codex shipped with the desktop app

A gateway's Codex works with nothing else installed. The desktop app carries OpenAI's own Codex package, still packed, and the server unpacks it the first time a gateway's Codex needs it. The person's own `codex` on `PATH` always wins.

- The pins moved to `apps/server/src/provider/codexRelease.json`, read by the server, the packager and `agentd/scripts/build-desktop.sh`. To move to a newer Codex, change that file only.
- A shipped archive gets the same size, SHA-256, entry and runtime checks as a download. An altered one is refused and nothing is installed.
- The shipped Codex is added at the end of `PATH` for gateway instances only. Codex signed in with ChatGPT keeps its own setup, and its managed install uses the shipped archive too.
- First run: Pi becomes the default at once, because it needs no setup. Codex takes over when it is ready with an OpenAI model. A default the person chose is never changed.
- A custom gateway without `/v1/responses` is named as such on its Codex, with Pi and opencode as the way out. An unclear answer changes nothing.
- Codex takes a provider named exactly "OpenAI" for OpenAI's own and asks it for `/v1/responses/compact`, which gateways lack. A gateway with that name is passed to Codex with its host added; the app still shows the name the person gave.
- Installer sizes, 0.7.5 before and after: Windows x64 248 to 445 MB, Linux AppImage 283 to 482 MB. Mac not built yet.
- Not covered: the WSL backend and remote servers get no archive, so Codex there comes from `PATH` as before. Claude Code and opencode are not shipped; Pi already is.

Ours: `apps/server/src/gateway/{gatewayCodex,gatewayCodexDefault,firstRunChoice}.ts`, `apps/desktop/src/backend/bundledArchives.ts`, `agentd/third-party/codex/LICENSE` (Codex's NOTICE and LICENSE), `agentd/scripts/build-desktop.sh` (`CODEX_DIST_DIR`, downloaded when unset).

## Upstream files changed

- `apps/server/src/provider/CodexInstallation.ts` — pins read from JSON, install from the shipped archive, `agentBinDirectory`.
- `apps/server/src/provider/CodexInstallation.test.ts` — the shipped archive: installs offline, altered is refused, kept through an update.
- `apps/server/src/provider/Drivers/CodexDriver.ts` — a gateway's Codex gets the environment, status text and first setup from `gatewayCodex.ts`.
- `apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts` — the driver can pass the environment it already built, so threads run the Codex that was checked.
- `apps/server/src/provider/providerInstallation.ts` — Install on a gateway's Codex uses the shipped archive, not OpenAI's script.
- `apps/server/src/server.ts` — one layer: Codex takes the first-run default.
- `packages/provider-core/src/server/instanceEnvironment.ts` — `appendPathDirectories`, split out of `withVendorCliInstallPath`.
- `apps/desktop/src/backend/DesktopBackendConfiguration.ts` and its test — `LIBRAOS_NEXT_CODEX_ARCHIVE` for the backend when the app carries the archive.
- `scripts/build-desktop-artifact.ts` and its test — `stageCodex` puts the pinned archive in `resources/codex`; the build fails when it is missing or altered. The Windows file limit goes up by one.
- `third-party-licenses.config.json` — Codex's licence in the app's list.
- `docs/user/welcome-page.md`, `docs/user/install.md` — the shipped Codex.

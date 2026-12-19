# 603 — Git shipped with the Windows app

A Windows machine without Git can create projects, and agents that need bash have one. The app carries PortableGit (Git for Windows with bash) as published, and the server unpacks it in the background when the machine has no Git.

- One pin: `apps/server/src/agentd/portableGitRelease.json`, read by the server, the packager and `agentd/scripts/build-desktop.sh`. The licence notice names the version too.
- The person's own Git always wins. With one on `PATH` nothing is unpacked; one installed later comes first, because ours is last.
- Its `bin` folder (`git`, `bash`, `sh`) goes on the server process's `PATH`, which agents and terminals inherit. The system `PATH` is not changed.
- It unpacks beside its final folder and is renamed into place, so a half-unpacked Git is never found. Creating a project and cloning wait for it.
- The unpacked copy has a default identity, the Windows user name with `user@localhost`, so the first commit works for people who never set one. Their own `user.name` and `user.email` override it.
- In the app it is named `portable-git.7z`: signing the Windows app changes every `.exe` inside, and its SHA-256 would no longer match.
- Measured in a Windows 11 VM with Defender on: 31 to 45 s to unpack, 426 MB, no window shown. Installer, Windows x64: 445 MB with Codex, 514 MB with Git as well.
- Not covered: macOS, Linux, the WSL backend and remote servers.

Ours: `apps/server/src/agentd/BundledGit.ts`, `apps/desktop/src/backend/bundledArchives.ts`, `agentd/third-party/git-for-windows/LICENSE`, `agentd/scripts/build-desktop.sh` (`PORTABLE_GIT_DIST_DIR`, downloaded when unset). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

## Upstream files changed

- `apps/server/src/server.ts` — prepares the shipped Git right after `fixPath`, before providers copy the environment. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/project/ManagedProjectFolders.ts` and its test — creating a project waits for it. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/sourceControl/SourceControlRepositoryService.ts` and its test — cloning waits for it. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/desktop/src/backend/DesktopBackendConfiguration.ts` and its test — `LIBRAOS_NEXT_GIT_ARCHIVE` for the backend. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `scripts/build-desktop-artifact.ts` and its test — `stagePortableGit`; the build fails when the pinned file is missing or altered. The Windows file limit goes up by one. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `third-party-licenses.config.json` — Git for Windows in the app's licence list. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/install.md` — the shipped Git.

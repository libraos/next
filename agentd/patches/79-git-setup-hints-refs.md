# Git setup, install hints and checkpoint refs (#79)

## Missing Git (79-a)

- `apps/server/src/sourceControl/SourceControlRepositoryService.ts` — a clone whose git spawn fails with ENOENT says "Git is not installed" with the platform's install command instead of "The repository could not be cloned.". See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/sourceControl/SourceControlRepositoryService.test.ts` — cover the Windows, Linux and macOS wording. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/client-runtime/src/operations/projects.ts` — the Git URL source needs setup, with discovery's Git install hint, when discovery reports git missing. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/client-runtime/src/operations/projects.test.ts` — cover Git URL readiness with git missing, present and not yet discovered. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/CommandPalette.tsx` — Local folder shows a warning with the same hint when git is missing; it stays usable. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Windows: the ENOENT check reads Effect's spawn error, which is the same on Windows; the winget wording is covered by a test with the platform set to `win32`, not run on a Windows machine. A Git installed while the app runs is found only after the PATH refresh part of #79 lands. Mobile's Git URL row follows the shared readiness; its Local folder row has no warning yet.

## Install hints per platform and Windows PATH refresh (79-b)

- `packages/source-control-core/src/shared/installHints.ts` (new) and `packages/source-control-core/package.json` — the Jujutsu, GitHub CLI and GitLab CLI hints, picked by the server's platform: Homebrew on macOS, winget or the jj install page on Windows, distribution packages or the jj install page on Linux. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/sourceControl/SourceControlDiscovery.ts` — the jj hint follows the platform; discovery also reads the registry PATH on Windows (`refreshWindowsPath`) next to the login shell refresh, so git, gh, glab and jj installed while the app runs are found.
- `packages/source-control-github/src/server/GitHubSourceControlProvider.ts` — the gh hint follows the platform. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/source-control-gitlab/src/server/GitLabSourceControlProvider.ts`, `driver.ts` — the glab hint follows the platform through `makeDiscovery`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/client-runtime/src/contractLabels.ts` — an INSTALL_HINTS entry for each platform's hint, since clients translate by exact English; `contractLabels.test.ts` checks every platform's hint has one and that Linux and Windows hints never say `brew`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/{web,mobile}/src/i18n/translations/*.json` — the new "Install Jujutsu from {url}." text in every locale.

- `packages/source-control-github/src/server/GitHubSourceControlProvider.ts` — the "gh is too old" sign-in detail points to https://cli.github.com/ or the package manager instead of `brew upgrade gh` on every platform (79-c); its test pins the text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Windows: the PATH refresh and winget wording are covered by tests with the platform set to `win32`, not run on a Windows machine.

## Clone PATH refresh and mobile Local folder warning (79-d)

- `apps/server/src/sourceControl/SourceControlRepositoryService.ts` — a clone whose git spawn fails with ENOENT re-reads the Windows registry PATH (`refreshWindowsPath`) and retries once when PATH gained a directory, so a Git installed while the app runs clones without a restart. Other platforms and an unchanged PATH keep the "Git is not installed" message. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/sourceControl/SourceControlRepositoryService.test.ts` — a Windows clone that only finds git after the registry read succeeds on the retry. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/projects/AddProjectScreen.tsx` — the Local folder row's subtitle shows discovery's Git install hint when git is missing; the row stays usable, as on web. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/projects/AddProjectScreen.test.ts` — cover that subtitle and that the row still opens. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

- `packages/provider-testing/src/replayWorkspace.ts` — the fixture's git commands set the test author and committer in their environment, so a host that exports `GIT_AUTHOR_NAME`/`GIT_COMMITTER_NAME` no longer fails `replayWorkspace.test.ts`. File outside **Owns**; it blocked this branch's check.

Other git spawns (status, worktrees, checkpoints) go through the same process environment, which discovery refreshes on every run and the clone now refreshes on its own; they do not re-read the registry themselves. Windows: covered by a test with the platform set to `win32`, not run on a Windows machine.

## Local folder that is not a Git repository (79-e)

- `apps/web/src/components/CommandPalette.tsx` — after Local folder adds a new project (typed, browsed or picked natively; they share one path), a local status read of the folder (`refreshLocalStatusForPicker` with `omitResult: false`; its default omits `isRepo`) shows a warning toast when the folder is not in a Git repository. The project is still added. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/CommandPalette.composition.browser.test.tsx` — cover the warning for a typed and a natively picked plain folder, and none for a repository. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/projects/AddProjectScreen.tsx` — the Local folder screen does the same with an alert. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/projects/AddProjectScreen.test.ts` — cover the alert and its absence. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile-nitro/src/features/projects/AddProjectScreens.tsx` — the Nitro Local folder screen does the same; it has no screen test harness, so it is covered only by the apps/mobile test of the same logic. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/{web,mobile}/src/i18n/translations/*.json` — regenerated for the new warning text, translated in every locale; CI's `i18n:check` fails without it. The web regeneration also reorders keys main had left out of order.

The check reads the existing status RPC, so it needs no contracts change and follows the server's own Git detection (the folder or any ancestor). A colocated jj repository has `.git` and does not warn; a jj repository without one warns, since worktrees and checkpoints need Git. Folders added from onboarding, `t3 <dir>` or a sidebar drop do not warn. Not checked in a real client (no browser panel or device in the session that wrote it). Windows: nothing here builds a path or spawns; not run on a Windows machine.

## Checkpoint refs (79-c)

- `apps/server/src/checkpointing/CheckpointStore.ts` — owns the checkpoint ref prefix, now `refs/agentd-desktop/orchestration-v2/checkpoints/`. A folder that still holds `refs/t3/orchestration-v2/checkpoints/` refs (one `for-each-ref` per folder per process tells) reads a checkpoint under its old name when only that exists, and deletes both names; folders without old refs pay nothing. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/checkpointing/CheckpointStore.test.ts` — a checkpoint named under `refs/t3/` is found, diffed, restored and deleted through its new name. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/orchestration-v2/CheckpointService.ts` — new checkpoints are named under the store's prefix. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/vcs/GitVcsDriver.ts` — the checkpoint commit message says "AgentD Desktop checkpoint" (nothing parses it). File outside **Owns**, three lines. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/pullRequest/PullRequestReviewGuideService.ts` — the review guide's per-run base ref is under `refs/agentd-desktop/review-guide/`; it is deleted when the run ends, so no old ones need reading. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/storageCleanup.ts` — a deleted thread's checkpoints are removed under both names, and submodule inspection ignores `refs/agentd-desktop/*` as it ignores `refs/t3/*`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/storageCleanup.test.ts` — fixtures hold refs under both names; the submodule case uses the new name. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Windows: ref names and git arguments are the same on Windows and nothing here builds a path; not run on a Windows machine. The capture index folder in `.git` keeps its `t3-checkpoint-indexes` name (not a ref; the issue does not ask for it).

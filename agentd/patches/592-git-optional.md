# Git is optional for people who never use it (#592)

The Windows app ships Git ([603](603-bundle-git.md)), so there these changes matter only when that Git could not be set up. They are for every other server without Git: Linux and remote servers, `lnext` on Windows, and a Mac without the command line tools, where the spawn lookup already answers "no Git" without opening Apple's installer ([2187](2187-no-git-installed.md)).

- `apps/server/src/project/ManagedProjectFolders.ts` and its test: without Git a new project is a plain folder (README and icon, no repository) instead of failing with "Install Git to create a project". In the Windows app it still waits for the shipped Git first.
- `apps/web/src/components/settings/SourceControlSettings.tsx`: a missing version-control tool reads "Optional, needed for code projects and plugins" with a neutral dot, not a warning and without an install hint; the empty state no longer asks to install Git.
- `apps/web/src/i18n/translations/*.json`: the two new lines of copy.
- `docs/user/source-control.md`: says Git is optional and what it is for.

First run, app start and the doctor command do not ask for Git. Mobile does not list version-control tools, so it needs no change.

## The install hint for every Git feature

- `apps/server/src/agentd/gitNotInstalled.ts` (ours): the per-platform "Git is not installed" text from #79, moved out of the clone service.
- `apps/server/src/vcs/GitVcsDriverCore.ts` and its test: a git command whose executable is missing says that text instead of "Failed to spawn Git process.", so worktrees, worker branches, commits and pushes give the same hint as cloning. A checkout folder that is gone does not: the spawner checks the folder first and fails differently.
- `apps/server/src/sourceControl/SourceControlRepositoryService.ts`: uses the shared text and check.

While the Windows app's Git is still unpacking (under a minute, once), a worktree or commit can say Git is not installed; only creating a project and cloning wait for it.

The text comes from the server, so it is in English in every client.

Not run on a Windows machine or a Mac without the tools: the tests take Git off `PATH` on Linux.

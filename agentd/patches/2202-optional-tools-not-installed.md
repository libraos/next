# 2202: a coding tool that isn't installed isn't "Setup failed" for a field that was never offered one

libraos/core#2202: accepting the LibraOS Engine agreement sets Engine up, and from then on a computer without Claude Code and Codex fails Engine's `claude` and `codex` checks. Someone who chose Operations on the Welcome page saw their computer's sidebar row turn red, **Setup failed**, with a shell command, while every chat worked.

The row's existing "not offered" case now covers this too. When the person's field makes developer tools optional and every check with status `fail` only says that Claude Code, Codex or Git is not installed, or that Git has no name and email, the row reads **Optional** with the neutral dot and the existing text, and **This machine** reads "set up" instead of naming a check or a default worker that isn't there. Any other failing check, alone or beside these, still reads **Setup failed**. Engineers, people who haven't answered the field question (Skip is an answer) and Cloud workspaces read as before.

**Engine gives only text for this**, as in [2170](2170-workspace-git-identity.md). The app matches the start of the detail in one place (`NOT_SET_UP`): `not found` for `claude` and `codex`, `git not found` for `git` (`checkClient` and `checkGit` in Engine, v0.1.36 to v0.1.42). A tool that is there but doesn't run starts with its path instead. If Engine rewords these, the row goes back to **Setup failed**.

**Background workers' service counts too when it was never installed.** Connecting a Cloud workspace writes Engine's config, and Engine then says it is set up although its setup never ran, so its `watchdog` check fails: `no LaunchAgent …` on macOS, `no task …` on Windows. A service that is there but stopped stays **Setup failed**. So does a missing one on Linux, where Engine's text doesn't tell the two apart.

**A Git without a name counts too.** A Mac without Apple's command line tools has a stub at `/usr/bin/git`, so Engine finds a Git and reports `git has no user.name or user.email`, the same text as a real Git without a name. Only commits need either, so for these fields that reads **Optional** as well.

The readiness itself is unchanged: **Hand to a worker** still starts nothing on such a computer and names the missing tool, and the Machines page and the LibraOS Engine page still show the failing checks.

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/agentdVisibility.logic.ts` (+ test): `onlyToolsNotSetUp`.
- `apps/web/src/components/agentd/AgentdIndicator.tsx` (+ browser test): the row, and **This machine**, which Settings → Workers shows too.
- `docs/user/workers.md`.

Upstream files changed: none.

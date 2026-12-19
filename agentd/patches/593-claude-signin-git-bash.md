# 593: Claude sign-in checks for a working Git Bash on Windows first

Claude Code on Windows runs through Git for Windows' bash; without one, `claude auth login` writes its config and then hangs. Since #603 the Windows app ships PortableGit for machines without Git (the fix #592 settled on), so the check waits for that Git to finish unpacking before it looks.

- `apps/server/src/provider/ClaudeAuth.ts`: on Windows, before starting `claude auth login`, wait for the shipped Git, find bash (`CLAUDE_CODE_GIT_BASH_PATH`, else next to each `git.exe` on `PATH` in order, so a shim before a real install does not hide it) and run `bash -c "exit 0"` with a 10s limit; login gets the bash that ran as `CLAUDE_CODE_GIT_BASH_PATH`. A missing or failing bash stops sign-in with a plain install step; nothing is left running.
- `apps/server/src/provider/ClaudeAuth.test.ts`: Windows simulated on POSIX: no Git, an override that cannot run or exits non-zero, a bash that appears only once the shipped Git settles, bash found beside a `git.exe` on `PATH` (Git for Windows' layout) that must run before sign-in starts, and a shim plus a broken Git ahead of a working install, whose bash the CLI receives.

Not verified on a real Windows machine: the tests simulate win32, and the bash is a shell script.

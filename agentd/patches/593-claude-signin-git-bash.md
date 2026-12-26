# 593: Claude sign-in on Windows finds a working Git Bash, and goes on without one

Git for Windows is optional for Claude Code on Windows: without its bash, the CLI uses PowerShell. Older versions could write their config and then hang without it. So a missing bash never blocks sign-in; it is named as a possible cause only when sign-in fails.

- `apps/server/src/provider/ClaudeAuth.ts`:
  - On Windows, before `claude auth login`, look for a bash: `CLAUDE_CODE_GIT_BASH_PATH` if set, else, once the Git the app ships (#603) has unpacked, the one next to each `git.exe` on `PATH` in order (a shim before a real install does not hide it), then in Git's default install folders (a Git installed after the app started is found without a restart). It must run and print its `$BASH_VERSION`. The search takes 10 seconds at most, the wait for the shipped Git included.
  - A bash that ran is passed to login and to the `claude auth status` after it as `CLAUDE_CODE_GIT_BASH_PATH`. Otherwise the person's own value stays as it is.
  - Without one, a failed sign-in adds the install step, or says the configured path did not run as bash.
  - On every system, a CLI that shows no sign-in link within 60 seconds is stopped with a message, instead of waiting for the 5-minute expiry.
- `apps/server/src/provider/ClaudeAuth.test.ts`: Windows simulated on POSIX: sign-in without a working bash (no Git, or a wrong configured path) succeeds, and names Git when it fails; a CLI that hangs before its link is stopped; the shipped Git's bash is awaited and used; a shim and a broken Git on `PATH` are passed over for a working install outside it.

Not verified on a real Windows machine: the tests simulate win32, and the bash is a shell script.

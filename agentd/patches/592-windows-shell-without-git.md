# Windows shell commands without Git (#592)

Pi's `bash` tool on native Windows needs Git Bash (or another bash on `PATH`, or `shellPath` in Pi's settings) and fails every command with "No bash shell found" without one. When Pi would find none it can start, Next starts Pi with `--tools -bash,+powershell`: the model runs commands through Pi's own PowerShell tool and every other default tool stays.

Still needed with the Git the Windows app ships ([603](603-bundle-git.md)): for a session started while that Git unpacks, an unpack that failed, Windows servers run without the desktop app, and machines with WSL. That Git comes last on `PATH`, so Pi finds WSL's `bash.exe` in System32 first.

What a reader of the code would not guess:

- It looks where Pi 1.6.0 looks, in its order, and asks the bash Pi would pick to run `exit 0`. Pi does not search past a configured `shellPath` or a Git Bash that exists but cannot run.
- WSL's launcher on `PATH` never counts, even when it starts: it runs commands inside Linux, where the Windows tools (pandoc, Python) are not found. A `shellPath` that names it is the person's own choice and is kept.
- PowerShell is only ever put in bash's place. A tool selection in the launch arguments (`--tools`, `--exclude-tools`, `--no-tools`, `--no-builtin-tools`) is left as it is, and so is a `defaultTools` setting that turns bash off.
- Only Pi's own settings file is read, not a project's `.pi/settings.json`.
- The swap is only for a Pi known to be 1.1.0 or later, the first to read `+name`/`-name` in `--tools` (its changelog). An older one, which Next still supports, reads them as the only tools to allow and starts with none. So `pi --version` is asked, in the session's folder, once a swap is due; other sessions never ask. When the version is older or can't be read, Pi keeps its `bash` tool, as before this change.

Ours: `packages/provider-pi/src/server/windowsShell.ts` (+ test).

Upstream files changed:

- `packages/provider-pi/src/server/adapter.ts` and its test: chat sessions add those arguments, and so do the short-lived copies of a session, whose requests must match the live one's.

Other providers: the Claude Agent SDK already uses PowerShell on Windows without Git Bash (its `shell_tool_missing` start-up failure needs both missing), and Codex runs commands through PowerShell on Windows. opencode needs no change: in its 1.19.6 Windows build the shell tool runs the configured shell or `COMSPEC` (`cmd.exe`), and its terminal picks `pwsh`, then `powershell`, and only then Git Bash.

Not run on a Windows machine: the tests set the platform to `win32` and answer the bash launches from a stub. Pi's `!` editor commands still use bash; Next does not send them.

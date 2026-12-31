# Triage an issue

Let your own coding agent investigate a LibraOS Next problem—reading local logs/state and helping draft a GitHub issue. The agent always asks before applying fixes or posting anything.

LibraOS Next names no source repository for triage, so by default the agent works from your machine only and gives you the finished issue text to file yourself. To let it also read the source for your installed version, check known issues and file the issue, set `LIBRAOS_NEXT_TRIAGE_REPOSITORY` to the repository's URL (such as `https://github.com/owner/repo`) in the server's environment (for `libraos triage`, in your terminal's).

## In the app

Open the command palette (`Cmd/Ctrl+K`) and run **Triage an issue**. A no-project thread opens on the active machine with the triage playbook attached—pick any provider, describe the problem, and send.

## In a terminal

If the app won't start or in-app triage fails, run:

```sh
libraos triage
# Or choose a specific CLI agent and model:
libraos triage --agent codex --model <model-id>
libraos triage --agent antigravity
```

Run it on the computer that runs LibraOS Next, where the command was installed with
it. If `libraos` is not found there, the install is from before it had that name:
type `t3` instead, or `lnext` in a WSL distro the desktop app set up. The desktop app
can add the command under **Settings → About**; see
[The `libraos` command](install.md#the-libraos-command).

Supports Claude Code, Codex, and standalone Antigravity (`agy` on `PATH` with its own sign-in; the managed ACP runtime does not include the standalone terminal CLI).

<a id="cli-reference-lnext"></a>

# CLI reference (`libraos`)

The `libraos` command runs and manages LibraOS Next servers, background services, remote access, threads, workflows, and diagnostics. Run `libraos --help` or `libraos <command> --help` for full flags.

See [Install LibraOS Next](./install.md#the-libraos-command) for installation.

## Running and connecting

| Command                            | Description                                                                                                                                                                 |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `libraos [path]` / `libraos start` | Start a foreground server and open the web app (optionally in a project directory).                                                                                         |
| `libraos serve`                    | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`).                                                                |
| `libraos app [path]`               | Open a directory as a project/thread in the running desktop app.                                                                                                            |
| `libraos up`                       | Interactive setup for remote access (LAN/direct access) plus background service (`--lan`, `--no-lan`, `--yes`).                                                             |
| `libraos status`                   | Show how other devices can reach this host (`--json`).                                                                                                                      |
| `libraos pair`                     | Generate a one-time pairing URL / QR code (`--tailscale`, `--scope <scope>`).                                                                                               |
| `libraos remote-control`           | Turn LibraOS remote access on (signing in with a browser code if needed), `off`, or show its `status`. See [Remote access](./remote-access.md#from-a-thread-or-a-terminal). |

## Background service and updates

| Command                                 | Description                                                                                                                                         |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `libraos service`                       | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `libraos update [version]`              | Update `libraos` and the service (`--channel nightly`, `--allow-downgrade`, `--yes`). No nightly builds are published at present.                   |
| `libraos install` / `libraos uninstall` | Put this version on your `PATH`, or remove the `libraos` launcher, background service and downloaded versions (keeps `~/.agentd-desktop/userdata`). |

`libraos up`, `libraos service install` and `libraos update` need a release mirror in `LIBRAOS_NEXT_RELEASE_BASE_URL` ([Update a server](./updating.md#update-a-server)).

## Threads, projects, and workflows

| Command            | Description                                                                                                                                                                                                                                                      |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `libraos thread`   | Script threads on the host (`start`, `send`, `show`, `configure`, `settle`, `unsettle`, `list`; supports `--wait`, `--json`, `--worktree`, `--local`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-libraos-thread). |
| `libraos project`  | Manage projects on the host (e.g. `libraos project add <path> --track <folder>`).                                                                                                                                                                                |
| `libraos workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                                                                           |

## Environments, auth, themes, and policy

| Command               | Description                                                                                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `libraos environment` | Name this environment on every device (`libraos environment name "Big Box"`, `--reset`), or link peer environments (`link <addr> --pairing-code <code> --access <mode>`, `--from <file>`). |
| `libraos auth`        | Manage pairing codes and sessions (`pairing create`, `session list/revoke/issue`).                                                                                                         |
| `libraos theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                                                        |
| `libraos policy`      | Validate, inspect, sign, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`, `sign`).                                    |

## Diagnostics and maintenance

| Command                 | Description                                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------- |
| `libraos doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read. |
| `libraos browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `libraos trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `libraos triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the triage playbook.                       |
| `libraos feedback`      | Inspect local agent feedback reports (`list [--json]`, `--kind`, `--subject`, `--expected`, `--actual`).   |

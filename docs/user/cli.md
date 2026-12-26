# CLI reference (`lnext`)

The `lnext` command runs and manages LibraOS Next servers, background services, remote access, threads, workflows, and diagnostics. Run `lnext --help` or `lnext <command> --help` for full flags.

See [Install LibraOS Next](./install.md#the-lnext-command) for installation.

## Running and connecting

| Command                        | Description                                                                                                                                                                 |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lnext [path]` / `lnext start` | Start a foreground server and open the web app (optionally in a project directory).                                                                                         |
| `lnext serve`                  | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`).                                                                |
| `lnext app [path]`             | Open a directory as a project/thread in the running desktop app.                                                                                                            |
| `lnext up`                     | Interactive setup for remote access (LAN/direct access) plus background service (`--lan`, `--no-lan`, `--yes`).                                                             |
| `lnext status`                 | Show how other devices can reach this host (`--json`).                                                                                                                      |
| `lnext pair`                   | Generate a one-time pairing URL / QR code (`--tailscale`, `--scope <scope>`).                                                                                               |
| `lnext remote-control`         | Turn LibraOS remote access on (signing in with a browser code if needed), `off`, or show its `status`. See [Remote access](./remote-access.md#from-a-thread-or-a-terminal). |

## Background service and updates

| Command                             | Description                                                                                                                                         |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lnext service`                     | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `lnext update [version]`            | Update `lnext` and the service (`--channel nightly`, `--allow-downgrade`, `--yes`). No nightly builds are published at present.                     |
| `lnext install` / `lnext uninstall` | Put this version on your `PATH`, or remove the `lnext` launcher, background service and downloaded versions (keeps `~/.agentd-desktop/userdata`).   |

`lnext up`, `lnext service install` and `lnext update` need a release mirror in `LIBRAOS_NEXT_RELEASE_BASE_URL` ([Update a server](./updating.md#update-a-server)).

## Threads, projects, and workflows

<<<<<<< HEAD
| Command          | Description                                                                                                                                                                                                      |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lnext thread`   | Script threads on the host (`start`, `send`, `show`, `list`; supports `--wait`, `--json`, `--worktree`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-lnext-thread). |
| `lnext project`  | Manage projects on the host (e.g. `lnext project add <path> --track <folder>`).                                                                                                                                  |
| `lnext workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                           |

## Environments, auth, themes, and policy

| Command             | Description                                                                                                                                                                              |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lnext environment` | Name this environment on every device (`lnext environment name "Big Box"`, `--reset`), or link peer environments (`link <addr> --pairing-code <code> --access <mode>`, `--from <file>`). |
| `lnext auth`        | Manage pairing codes and sessions (`pairing create`, `session list/revoke/issue`).                                                                                                       |
| `lnext theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                                                      |
| `lnext policy`      | Validate, inspect, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`).                                                |
=======
| Command       | Description                                                                                                                                                                                                                                                 |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `t3 thread`   | Script threads on the host (`start`, `send`, `show`, `configure`, `settle`, `unsettle`, `list`; supports `--wait`, `--json`, `--worktree`, `--local`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-t3-thread). |
| `t3 project`  | Manage projects on the host (e.g. `t3 project add <path> --track <folder>`).                                                                                                                                                                                |
| `t3 workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                                                                      |

## Environments, auth, themes, and policy

| Command          | Description                                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `t3 environment` | Name this environment on every device (`t3 environment name "Big Box"`, `--reset`), or link peer environments (`link <addr> --pairing-code <code> --access <mode>`, `--from <file>`). |
| `t3 auth`        | Manage pairing codes, sessions, and T3 Connect device approvals (`pairing create`, `session list/revoke/issue`, `connect-device list/approve/revoke`).                                |
| `t3 theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                                                   |
| `t3 policy`      | Validate, inspect, sign, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`, `sign`).                               |
>>>>>>> upstream/main

## Diagnostics and maintenance

| Command               | Description                                                                                                |
| --------------------- | ---------------------------------------------------------------------------------------------------------- |
| `lnext doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read. |
| `lnext browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `lnext trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `lnext triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the triage playbook.                       |
| `lnext feedback`      | Inspect local agent feedback reports (`list [--json]`, `--kind`, `--subject`, `--expected`, `--actual`).   |

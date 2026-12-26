# Updating LibraOS Next

## Update the desktop app

The desktop app checks the [releases page](https://github.com/libraos/next/releases)
at launch and every hour, and again when you open Settings or come back to the app
if it last looked more than 30 minutes ago. It asks before installing a new release
(**Settings → About** also has **Check for Updates**), and its button names the
version it offers. On Windows and Linux (the
AppImage or the `.deb`) it downloads the update, checks it against the checksum the
release lists, and installs it. On macOS it does the same from 0.4.0, the first
notarized release. Versions up to 0.3.1 were not notarized, so on macOS they open
the release page instead: download 0.4.0 or later, check it against `SHA256SUMS`,
and install it over the old one once (see [Install LibraOS Next](./install.md#desktop-app)).
On Windows, a version from 0.4.0 installs only updates signed by Nebula Nova, Inc.
Your threads, settings and data stay, since the new version uses the same app id
and data folder.

<<<<<<< HEAD
### From AgentD Next
=======
On a machine that is always on (up about 22 hours a day for two of the last three days), the desktop app and the T3 Code background service download updates for their current track in advance. On other machines, such as laptops and new installs, updates download when you choose to update. Preparing an update leaves the app and server running. Choose when to install it, since restarting can interrupt work. Nightly builds can download several times a day. The desktop app also waits for you when Windows or NetworkManager marks the connection as metered.
>>>>>>> upstream/main

LibraOS Next is the new name of AgentD Next, and AgentD Next 0.2.x offers LibraOS
Next as its next update. What it does depends on the system:

<<<<<<< HEAD
- **Windows:** the update installs LibraOS Next, uninstalls AgentD Next and starts
  LibraOS Next. Installing LibraOS Next by hand also uninstalls AgentD Next.
- **Linux, AppImage:** the update replaces the AppImage file with LibraOS Next and
  starts it.
- **Linux, `.deb`:** the update installs the `lnext` package, which removes
  the `agentd-desktop` package. AgentD Next then closes without starting again:
  start LibraOS Next from your applications menu.
- **macOS:** the update opens the LibraOS Next release page. Install
  `LibraOS Next.app`, then delete `AgentD Next.app` (or `AgentD Desktop.app`, an
  earlier name) from Applications; while it is there, it keeps offering the update.
=======
- Hover to preview what will update; click while running to view per-machine progress or retry failures.
- Confirmation dialogs show which machines are skipped (offline, manual-only, or already refused by the server's own check) and how many active threads will pause/resume.
- Choose **Later** on the desktop restart countdown to restart when ready.
>>>>>>> upstream/main

On its first start LibraOS Next copies AgentD Next's window settings and sign-in
and leaves AgentD Next's own copy as it is. Threads, settings and the background
service carry over, since both apps use the same data folder. Do not run AgentD
Next and LibraOS Next at the same time: only one of them can run the local server.

An administrator can point the desktop app at their own update mirror with the
managed policy's `updates.feedUrl` ([Managed policy](./managed-policy.md#updates)).
With a mirror set, the desktop app checks the mirror instead.

## Update a server

A server you run with `lnext` from the desktop app updates with the app. The
`lnext update` command and the **Update server** action for remote servers
need a release mirror: set `LIBRAOS_NEXT_RELEASE_BASE_URL` on the server's machine to a
mirror laid out like a GitHub release's downloads, or use the managed policy's
`updates.feedUrl`. Without one they report "Updates are not configured for this
build" and make no network request. With `LIBRAOS_NEXT_RELEASE_BASE_URL` set, the server also
looks up release information for the npm package `t3`, through `npm` or, when npm is not
installed, the public npm registry. For a server built from source, update it with
`git pull` and a rebuild.

## Before you update

Server updates restart the connection and can interrupt active agents and
terminal commands. Saved threads, settings, and project files remain.

**Settings → Maintenance → Continue threads after restarts** is on by default.
It resumes supported active threads after an update, crash, or machine
restart. Changes are saved to connected environments that support this setting;
update older servers first. If a supported environment was offline or has a
different value, the setting shows **Mixed across selected environments**; set it
again after that environment connects.
LibraOS Next must start again on that machine;
the setting does not enable automatic startup. Terminal commands may still be
interrupted, and threads without saved provider resume state need a new message.
A thread that finished its turn to wait on a subagent, a background task, a Claude
monitor or `sleep` timer, or a command or other monitor the agent said it was waiting on is woken and told that this work
stopped. Other background shells and monitors, such as a dev server and its
watchdog, do not wake it; the thread learns about them with your next message.
A thread is not resumed while it waits for your approval, answer, or secret, or
while it is archived, snoozed, or settled. After three consecutive crash recoveries
of an unfinished turn, the thread waits for your next message, even when crashes
are more than five minutes apart. A completed turn or a planned shutdown resets
that limit.

Updates from the previous orchestration system preserve conversation transcripts but cannot carry
every kind of runtime history forward. Read [Threads from older LibraOS Next versions](./thread-migration.md)
before continuing an important older thread.

## When versions don't match

A client and server must speak the same orchestration protocol. If they do not, the connection is
refused rather than running half-upgraded:

- An app newer than the server is blocked before connecting, with a notice telling you to update
  LibraOS Next on the machine named in the notice.
- A server newer than your app refuses the connection with an update message.

Update the side the notice names, then reconnect.

## If an update fails

Keep the client open until it reconnects or reports a failure. A failed service
update can roll back to the previous version. If the update still fails:

1. Retry the offered action once.
2. Check that you updated the server's machine, not only the device you are using.
3. For a command-line server, stop it and relaunch the exact version shown in the notice.

Only one server can use a LibraOS Next home directory at a time. If startup reports that
another server owns it, stop that server before retrying, or use a separate home
directory and pair with the running server.

## Update providers

<<<<<<< HEAD
**Settings → Providers** shows provider updates for the selected environment.
**Update all** updates every outdated provider on every connected environment
at once. Hover it to see which providers it will update. A provider is left out
when any of its enabled, outdated instances offers only a manual update command,
or when its instances use different update commands, such as two instances that
run different CLI installs. Update those by hand, or point every instance of the
provider at the same CLI.

After a successful provider CLI update, LibraOS Next refreshes model discovery for
every enabled instance of that provider using its own configuration. Connected
clients receive the refreshed catalogs automatically. The model catalog is the
one bundled with the release; a server downloads a newer one only when
`LIBRAOS_NEXT_MODEL_MANIFEST_URL` names it and provider update checks are on.

Provider updates do not restart running chats. An existing session can keep
using the previous CLI until it ends. If discovery fails, check the provider
status and refresh it again.
=======
Open **Settings → Providers** and click **Update** on a provider or **Update all** across connected environments. Running chats keep using their current CLI until they end; new sessions and model catalogs refresh automatically. (Provider update checks in **Settings → Maintenance** must be enabled to fetch model catalog updates.)

Turn on **Automatically update provider CLIs** (**Automatic updates** on mobile) in **Settings → Providers → Advanced** to install compatible updates per environment when no agent is working or waiting for your approval. A new release is installed once it has been out for a day, and a failed update is retried once a day later (requires provider update checks).

## Mobile updates

- Update connected environments and providers from **Settings → Environments** on mobile. A provider's own page in **Settings → Providers** can also install a recommended version and copy the update command, and **Update all** at the top of **Providers** updates every provider that is behind on the environments you have selected. It leaves out environments you can only view and installations T3 Code can't update itself, and it is hidden while a project is selected.
- Update the mobile app via the App Store or Google Play (background over-the-air updates apply on next app switch and preserve drafts/queued messages).
- When a newer store release has been out for about half a day and your device has not installed it, the thread list shows **Update available**. Dismissing it hides that release; **Settings → About** keeps the link.

## Troubleshooting

- **Version mismatch**: Update whichever side (app or server) the connection notice names.
- **Failed update**: Retry once; confirm you updated the host machine (not just the client) and that only one server owns the T3 home directory.
- **Update refused: run the command from the refusal on the server machine**: A background service last started by an older version may roll an update back when its database upgrade takes long. After an earlier timeout, or with a large database, the server refuses the update from the app and keeps running. Update on the host once instead, in a terminal outside T3 Code, since stopping the service closes T3 Code's terminals. It has no time limit but makes no backup, and the server is down until the upgrade ends. On Linux:
  1. Stop the service: `systemctl --user stop t3code`.
  2. Copy the database file that the message names, with any `-wal` and `-shm` files beside it. For the default T3 home: `mkdir -m 700 ~/t3-backup && cp ~/.t3/userdata/statev2.sqlite* ~/t3-backup/`. Versions before 0.1.0 use `state.sqlite` instead of `statev2.sqlite`.
  3. Run the command from the message (`t3 update --yes --base-dir <T3 home>`). It returns right away and the service finishes the upgrade; follow "Upgrading database (N of M)" in `userdata/logs/boot-service.log` in that T3 home. If the upgrade is interrupted, finished steps are kept and only the interrupted one starts over. Later updates can run from the app again, however long the database upgrade takes.
- **macOS Alpha → Beta**: Open `/Applications/T3 Code (Beta).app` manually and re-pin it to the Dock.
- **Desktop won't start?** If the recovery window reports an incompatible migration history, use the build that last wrote to the database or install a compatible update. Select **Update** if available or **Copy details** for a bug report.

### Update refused: old service launcher

An app update replaces the server process, but an older background service launcher keeps running until the service restarts. Launchers from before `0.1.17-nightly.20261217.6373` (or launchers whose version cannot be verified) can damage the database if an update rolls back, so T3 Code refuses the remote update and leaves everything running unchanged.

#### If the error gives a `t3 service restart` command

Your service definition already points to a safe launcher, and only the old launcher process is still running. Run the `t3 service restart` command from the error on the server machine (keeping its `--base-dir` flag if shown), wait for the server to reconnect, and update from the app again. You do not need the manual steps below.

#### Manual update on the server

Use these steps when a restart is not enough or the running launcher could not be verified.

> **Warning:** This manual update path makes **no automatic database backup**. Do not skip the backup step below.

First, identify the T3 home directory (`<T3 home>`) and database path for the service:

- The default T3 home is `~/.t3` on Linux/macOS and `%USERPROFILE%\.t3` on Windows (`$HOME\.t3` in PowerShell).
- If the service uses a custom home, run `t3 service status` or inspect the installed service definition:
  - **Linux**: Check `T3CODE_HOME` in `systemctl --user cat t3code.service` (`~/.config/systemd/user/t3code.service`).
  - **macOS**: Check `T3CODE_HOME` in `~/Library/LaunchAgents/com.t3tools.t3code.service.plist`.
  - **Windows**: Check the `--base-dir` argument in the `t3code-<domain>-<user>` task's action in Task Scheduler.
- The database is `<T3 home>/userdata/statev2.sqlite` (versions before `0.1.0` use `state.sqlite`).

Then follow these steps in order:

1. **Disconnect all T3 Code SSH environments for this home** on every desktop before stopping the service. Keep them disconnected on every desktop until recovery is complete, so a desktop SSH environment does not reconnect and start another server against the same database while the service is stopped. Regular SSH terminals can stay open.
2. **Stop the running service** while keeping its service definition installed:
   - If you started `__service-launcher` in the foreground, press `Ctrl-C` in its terminal.
   - **Linux**: Run `systemctl --user stop t3code.service`. Keep the unit installed.
   - **macOS**: Run `launchctl bootout gui/$(id -u)/com.t3tools.t3code.service`. Keep the plist (`~/Library/LaunchAgents/com.t3tools.t3code.service.plist`).
   - **Windows**: Open Task Scheduler, find the `t3code-<domain>-<user>` task (for `%USERDOMAIN%` and `%USERNAME%`), **disable** it, and then **End** it. Keep the task.
3. **Wait for both the launcher and server processes to exit completely** before touching the database:
   - **Linux**: Confirm `systemctl --user status t3code.service` shows the service is inactive with no running processes.
   - **macOS**: Confirm `launchctl print gui/$(id -u)/com.t3tools.t3code.service` reports that the service could not be found (plain `bootout` can return before shutdown finishes).
   - **Windows**: Confirm the task shows Ready/Disabled in Task Scheduler and no `t3.exe` process for this home is still running.
4. **Copy the database with its `-wal` and `-shm` files** (this path makes no automatic backup):
   - **Linux / macOS** (replace `~/.t3` with your `<T3 home>` and `statev2.sqlite` with `state.sqlite` if pre-0.1.0):
     ```sh
     mkdir -m 700 ~/t3-backup && cp ~/.t3/userdata/statev2.sqlite* ~/t3-backup/
     ```
   - **Windows (PowerShell)** (replace `$HOME\.t3` with your `<T3 home>` and `statev2.sqlite` with `state.sqlite` if pre-0.1.0):
     ```powershell
     New-Item -ItemType Directory "$HOME\t3-backup" -ErrorAction Stop | Out-Null
     Copy-Item "$HOME\.t3\userdata\statev2.sqlite*" "$HOME\t3-backup\" -ErrorAction Stop
     ```
   Use a new backup directory name if `t3-backup` already exists so you never overwrite an earlier backup or mix `-wal` files from different runs. Verify that the main database file and any `-wal` and `-shm` files beside it were copied.
5. **Run the update in a fresh terminal outside T3 Code** (a fresh PowerShell window on Windows):
   - **Linux / macOS**:
     ```sh
     t3 update --yes --base-dir ~/.t3
     ```
   - **Windows (PowerShell)**:
     ```powershell
     t3 update --yes --base-dir "$HOME\.t3"
     ```
   Replace `~/.t3` / `$HOME\.t3` with your `<T3 home>` so an outside shell's `T3CODE_HOME` cannot redirect the update. Pass `--channel nightly` if this host tracks Nightly, or pass an exact release (`t3 update <version> --yes --base-dir <T3 home>`).
6. **Check and repair the service**: With the updated `t3` CLI and the same `--base-dir`, check `t3 service status --base-dir <T3 home>`. If the service is stopped, disabled, or missing (including on Windows after disabling the Task Scheduler task), run `t3 service install --base-dir <T3 home>`. Once the service is running again, you can reconnect the T3 Code SSH environments from step 1.
>>>>>>> upstream/main

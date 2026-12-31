# Install LibraOS Next

LibraOS Next runs coding agents on your computer and lets you control them from its
desktop or web app. Install it on the machine where the agents will work.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch LibraOS Next first and set up providers from the [Welcome page](./welcome-page.md) or **Settings → Providers**.

## Desktop app

Download an installer from the
[releases page](https://github.com/libraos/next/releases). Each
release lists its files and a `SHA256SUMS` file; installers are named
`LibraOS-Next-<version>-<arch>.<ext>`, except the AppImage, which has no version
in its name so that updates replace it in place.

| System                | File                                                |
| --------------------- | --------------------------------------------------- |
| macOS (Apple silicon) | `LibraOS-Next-<version>-arm64.dmg` or `…-arm64.zip` |
| macOS (Intel)         | `LibraOS-Next-<version>-x64.dmg` or `…-x64.zip`     |
| Windows (x64)         | `LibraOS-Next-<version>-x64.exe`                    |
| Linux (x64)           | `LibraOS-Next-x86_64.AppImage` or `…-amd64.deb`     |

From 0.2.0 the app checks for a new release at launch and regularly after (see
[Updating LibraOS Next](./updating.md)), and asks before installing it (Settings → About also has **Check for Updates**). On
Windows and Linux it downloads and installs the update. On macOS it does the same
from 0.4.0; versions up to 0.3.1 open the
release page, and you install the new version by hand. 0.1.10-agentd.8 and
earlier do not check: install 0.2.0 by hand once.

Earlier releases carry earlier names in their file names: AgentD Next
(`AgentD-Next-…`), and up to 0.1.10-agentd.6 AgentD Desktop (`AgentD-Desktop-…`).
AgentD Next 0.2.x updates itself to LibraOS Next on Windows and Linux; on macOS,
install LibraOS Next by hand and delete AgentD Next
([From AgentD Next](./updating.md#from-agentd-next)). Its first start copies
AgentD Next's window settings and sign-in, and AgentD Next's own folder is left
as it was.

Check the download against `SHA256SUMS` before opening it, for example with
`sha256sum` on Linux or `shasum -a 256` on macOS. A matching checksum shows the
file is the one published; it is not a publisher signature.

From 0.4.0, the macOS app is signed with Nebula Nova, Inc.'s Developer ID and
notarized by Apple. The first time you open it, macOS asks you to confirm an
app downloaded from the internet; it does not report an unverified developer.

Windows installers from 0.4.0 are signed by Nebula Nova, Inc. To check one,
right-click the `.exe`, choose **Properties → Digital Signatures**, and make sure
the signer is Nebula Nova, Inc.; do not run a newer installer without it.
SmartScreen may still warn for a while after a release: check that it names
Nebula Nova, Inc. as the publisher, then choose **More info → Run anyway**.

The Linux AppImage and `.deb` are not signed; check them against `SHA256SUMS`.

Releases up to 0.3.1 are unsigned on Windows and not notarized on macOS, so the
operating system warns the first time you open one. On macOS, try to open the
app once, then use **System Settings → Privacy & Security → Open Anyway**. On
Windows, choose **More info → Run anyway** in the SmartScreen dialog. Do not
override a malware warning or a block your organization enforces.

The installers include LibraOS Engine and its Skills. LibraOS Next is not in app stores
or package managers such as Homebrew, winget, the AUR or nixpkgs; the packages
there are upstream's and not part of LibraOS Next.

If Claude Code, Codex or opencode was connected to LibraOS Engine (formerly LibraOS Core,
and agentd before that) by an earlier install whose copy is no longer there (for
example AgentD Desktop's), LibraOS Next connects that agent again once, with the
LibraOS Engine it carries. An agent you never connected, or one connected to a copy that is still
there, is left as it is; if the repair fails, LibraOS Engine shows "needs attention"
with its own fix.

<a id="libraos-engine-names"></a>

### LibraOS Engine's command and its earlier names

LibraOS Engine's command is `libraos-engine`, and every command LibraOS Next suggests or
lets you copy uses it. After you accept on first launch, the app installs it for your terminal
in `~/.local/bin` (on Windows, `%LOCALAPPDATA%\Programs\agentd`), next to its earlier name
`agentd`. If that folder holds a newer `agentd` you installed yourself, the app leaves the folder
alone; run LibraOS Engine's installer again to add `libraos-engine` next to the earlier names.

LibraOS Engine was called agentd, then LibraOS Core. These names keep the old spelling so that
existing installs keep working. You don't need to change or move any of them:

| Name                                                                                                   | What it is                                          | What to do                                                                                    |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `libraos-core`, `agentd`                                                                               | Earlier names of the `libraos-engine` command       | Nothing. Both still run LibraOS Engine; use `libraos-engine` in new scripts.                  |
| The `agentd` MCP server: `claude mcp get agentd`, `codex mcp get agentd`, tools named `mcp__agentd__…` | How your agents reach LibraOS Engine                | Keep it. `libraos-engine connect` registers it under this name, and saved permissions use it. |
| `~/.config/agentd` and the data folder `~/.local/share/agentd`                                         | LibraOS Engine's settings and task history          | Leave them where they are. LibraOS Engine reads them there.                                   |
| `https://console.libraos.com/agentd/install.sh` and `install.ps1`                                      | LibraOS Engine's installer                          | Use them as they are. They install `libraos-engine`.                                          |
| `AGENTD_*` environment variables and the `agentd-*` background services                                | Settings and services LibraOS Engine reads and runs | Keep them. LibraOS Next checks and repairs the services under these names.                    |

### Linux

To launch the AppImage, open a terminal in its download folder:

```bash
chmod +x ./LibraOS-Next-*x*64.AppImage
./LibraOS-Next-*x*64.AppImage
```

To install the `.deb`:

```bash
sudo apt install ./LibraOS-Next-<version>-amd64.deb
```

<a id="the-libraos-next-command"></a>
<a id="the-lnext-command"></a>

### The `libraos` command

The desktop app includes the `libraos` command-line tool. `lnext`, `libraos-next`
(`libraos-next.cmd` on Windows) and the earlier names `agentd-next` and `t3` are
installed beside it and run the same command, so scripts that use them need no
change. An update adds `libraos` beside a command installed before it the next time
the app starts. A
new install sets it up on first launch; after an update, or any time, choose
**Install** next to the command in **Settings → About**. On macOS and Linux it adds a link in `~/.local/bin` (or
`~/bin`); on Windows it adds the app's command folder to your `PATH`. Open a new
terminal afterwards. If the folder is not on your `PATH`, **Add to PATH** on the
Welcome page or in **Settings → About** adds one line to your shell's startup
file. **Remove** takes it off, and the app does not add it again. If one of these
names is already a file, link or folder of your own, the app leaves it as it is.

| Task                                  | Command                                                                               |
| ------------------------------------- | ------------------------------------------------------------------------------------- |
| Start the server and open the web app | `libraos`                                                                             |
| Start the server without a browser    | `libraos serve`                                                                       |
| Allow access from your other devices  | `libraos serve --lan` ([details](./remote-access.md))                                 |
| Keep it running in the background     | `libraos service install`, with a release mirror ([details](./background-service.md)) |
| Reclaim database space                | `libraos doctor` ([details](./background-service.md#reclaim-database-space))          |

Run `libraos --help` for the full reference. If it reports an already running
server, run the `pair` command it names and open the pairing URL to connect to that
server. Stop it before starting a replacement, or use a different `--base-dir` for
an independent server.

There is no npm package for LibraOS Next. To run a server without the desktop
app, build it from source as described in the repository's README, or run the
repository's `scripts/install.sh` (`scripts/install.ps1` on Windows) with
`T3CODE_VERSION` set to a release and `T3CODE_RELEASE_BASE_URL` to where releases
are downloaded from. The script puts the `libraos` command in `~/.local/bin`, with
`lnext`, `libraos-next` and `t3` as other names for it. If another program already
has one of those three names, the script leaves it alone and tells you. If another
command is already called `libraos`, including the desktop app's, the script stops
and leaves your commands as they were. Set `T3CODE_INSTALL_BIN_DIR` to another
folder and run the script again.

An older install has only `t3`. Run `t3 update` twice: the first run installs the
new version, and the second adds `libraos` and the other names. If `libraos` in that
folder belongs to something else, such as the desktop app, your command stays `t3`
and keeps updating. The next update after that name is free adds the rest.

Also set `T3CODE_HOME` to `~/.agentd-desktop`, the folder `libraos` uses by default;
the script's own default is `~/.t3`, where `libraos update` and `libraos uninstall`
find the install only with `--base-dir ~/.t3`.

### Windows Subsystem for Linux

Choose a WSL distro in **Settings → Sharing & access** to run agents and projects
there. Install the provider CLIs inside that distro. LibraOS Next installs its own
server runtime there automatically; the first launch after an app update can
take longer.

When the app runs only its WSL server, **Install** in **Settings → About** puts the
command inside the distro as `libraos` and `lnext`. A command either name already
belongs to is left alone, and Settings shows the one that was installed. A distro set
up by an earlier version of the app has only `lnext`: type that where this guide says
`libraos`, or choose **Remove** and then **Install** to get both names.

### Open a project from a terminal

With the desktop app already running on the same machine:

```bash
libraos app
```

This opens a new thread for the current directory, adding the project if needed.
Pass a path, such as `libraos app ../my-project`, to open another directory. It
requires the desktop app, so a standalone server or an SSH session is not enough. If
the command cannot reach the app, start or update the desktop app and try again.

### Drop a folder on the sidebar

Drag one or more folders from Finder, Explorer, or your file manager onto the
sidebar. Each one opens as a project on this computer, the same as `libraos app`.
Files dropped on a thread still attach to that thread. Browsers do not share
folder paths, so in the web app use **Add project** instead.

## Mobile app

LibraOS Next for iPhone and Android is a remote control for LibraOS Next on your own
computer: agents keep running there. It is coming to the App Store and Google Play;
the links will be here at launch. Upstream's apps in the stores are
not part of LibraOS Next.

To connect the phone, pair it with your computer as described in
[Remote access](./remote-access.md#pair-over-a-lan-or-private-network).

## Providers

Open **Settings → Providers**, select the environment, and enable the providers you use. Installation and sign-in always happen on the **environment's machine**. The mobile app lists each account once for all your environments: tap one, then an environment, to turn it on, sign in, or change its settings and environment variables. **Add provider** adds another account or provider to the environments you choose. If Codex, Claude or Antigravity is missing on an environment, you can install it there as you sign in. The same page updates a provider that is behind, or shows the command to run when LibraOS Next can't update that installation.

| Provider            | Install and authenticate                                                                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Codex               | [Connect with ChatGPT](./providers-codex.md#connect-a-chatgpt-account), or install [Codex CLI](https://developers.openai.com/codex/cli) and run `codex login`. |
| Claude              | Install [Claude Code](https://claude.com/product/claude-code), then run `claude auth login`.                                                                   |
| Cursor              | Install [Cursor CLI](https://cursor.com/cli), then run `agent login`.                                                                                          |
| Grok Build          | Install [Grok Build CLI](https://x.ai/cli), then run `grok login`.                                                                                             |
| Kiro                | Install [Kiro CLI](https://kiro.dev/docs/cli/), then run `kiro-cli login`.                                                                                     |
| OpenCode            | Install [OpenCode](https://opencode.ai), then run `opencode auth login`.                                                                                       |
| Antigravity         | Install and sign in with Google from LibraOS Next's provider settings.                                                                                         |
| Pi                  | Install [Pi](./providers-pi.md#set-up-pi) with Node.js 22.19 or newer, then run `pi` and `/login`.                                                             |
| Muse Code           | Install [Muse Code](https://dev.meta.ai/docs/muse-code) on the server, run `muse login`, then enable it in Settings → Providers.                               |
| fx                  | Install [fx](https://fx.sh) with `curl -fsSL https://fx.sh/setup.sh \| bash`, then run `fx login`.                                                             |
| GitHub Copilot      | Install the [Copilot CLI](./providers-copilot.md) with `npm install -g @github/copilot`, then sign in from the Welcome page or Settings.                       |
| ACP Registry agents | Add other [ACP agents](./providers-acp.md#add-an-agent) from **Settings → Providers → Add provider → More agents**.                                            |

Provider CLIs must be on the server's `PATH`. If LibraOS Next cannot find one, set its
**Command** in provider settings, especially when using a version manager.
The desktop app carries its own Codex for [gateways](./welcome-page.md#api-keys-and-gateways),
used when none is on `PATH`.

The Windows app also carries Git, used when the machine has none. It is set up in the background the
first time the app starts, and a Git you install yourself is used instead.
Cursor's executable is `cursor-agent`, although its login command is
`agent login`. Codex connected through ChatGPT and Antigravity can use their
managed runtimes without a `PATH` entry.

LibraOS Next warns when a provider version has known compatibility problems with your
release. Check **Settings → Providers** on that environment for the recommended
version or range. When its package manager supports installing a specific version,
you can install the recommendation there. Otherwise use the provider's installer
on the environment's machine. An unlisted version is unverified.

When a provider CLI is behind its latest release, its settings page shows the
available version. **Update** runs the installer that owns the CLI
(Homebrew, mise, or a global npm, pnpm, Yarn, Bun, Volta, or Vite+ install), or
the CLI's own update command when LibraOS Next cannot tell. Claude, Codex, and
OpenCode installs LibraOS Next cannot identify stay manual: update them through the
installer you used. LibraOS Next runs `mise upgrade`
only for a tool your mise config requests as `latest` when the provider's binary
path is a mise shim or under the tool's `installs/<tool>/latest` link; update a
pinned version, or a path into one version's directory, through mise yourself.
Update a CLI installed with Nix through Nix.
Cursor and Antigravity update with LibraOS Next. Homebrew and Chocolatey installs
compare against the version their package manager offers, which can trail the
npm release; update Claude installed with Chocolatey through Chocolatey.

The managed runtimes for Antigravity and for Codex connected through ChatGPT
first install the release LibraOS Next tested. When LibraOS Next finds a newer compatible
release, their setup in **Settings → Providers** offers an update.

Add another provider instance for a separate account or configuration. Each
instance can have its own environment variables, such as API keys or a custom
base URL. Mark secret values as sensitive; after saving, LibraOS Next does not display
their original values.

For provider-specific setup and accounts, see [Codex](./providers-codex.md),
[Claude](./providers-claude.md), [OpenCode](./providers-opencode.md),
[Antigravity](./providers-antigravity.md), [Kiro](./providers-kiro.md),
[Pi](./providers-pi.md), [GitHub Copilot](./providers-copilot.md), [Muse Code](./providers-muse.md), [fx](./providers-fx.md), and
[ACP Registry agents](./providers-acp.md).

### Provider check timeouts

If a provider works in its CLI but LibraOS Next reports a timeout while checking it,
allow more time in the LibraOS Next server's environment. For example, give Codex and
Claude readiness checks 60 seconds:

```bash
LIBRAOS_NEXT_CODEX_PROBE_TIMEOUT_MS=60000 LIBRAOS_NEXT_CLAUDE_PROBE_TIMEOUT_MS=60000 libraos serve
```

For a remote environment, set these on the machine running the LibraOS Next server.
Keep them in your launcher or service configuration to retain them across
updates, then restart the server. For systemd, add
`Environment=LIBRAOS_NEXT_CODEX_PROBE_TIMEOUT_MS=60000` under `[Service]` in a service
override, reload systemd, and restart the service. Provider instances can also
set their own overrides in Settings → Providers.

Each variable extends that provider's readiness-probe deadlines; a phase whose
default is already longer keeps its default. Providers with several phases can
take longer than one deadline in total. Values must be whole milliseconds no
greater than 2147483647; unset or invalid values keep the defaults. The earlier
`T3CODE_` spellings of these names still work.

| Provider            | Environment variable                         |
| ------------------- | -------------------------------------------- |
| Codex               | `LIBRAOS_NEXT_CODEX_PROBE_TIMEOUT_MS`        |
| Claude              | `LIBRAOS_NEXT_CLAUDE_PROBE_TIMEOUT_MS`       |
| Cursor              | `LIBRAOS_NEXT_CURSOR_PROBE_TIMEOUT_MS`       |
| Antigravity         | `LIBRAOS_NEXT_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Grok                | `LIBRAOS_NEXT_GROK_PROBE_TIMEOUT_MS`         |
| Kiro                | `LIBRAOS_NEXT_KIRO_PROBE_TIMEOUT_MS`         |
| fx                  | `LIBRAOS_NEXT_FX_PROBE_TIMEOUT_MS`           |
| Pi                  | `LIBRAOS_NEXT_PI_PROBE_TIMEOUT_MS`           |
| Muse Code           | `LIBRAOS_NEXT_MUSE_PROBE_TIMEOUT_MS`         |
| OpenCode            | `LIBRAOS_NEXT_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry agents | `LIBRAOS_NEXT_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

Longer deadlines also take longer to report a stalled check. These overrides
cover readiness and discovery, including OpenCode server startup. Usage and
config enrichment retain their own shorter limits. Turn execution, package
installation, update checks, and shutdown limits keep their existing behavior.

## Next steps

- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): choose when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Running in the background](./background-service.md): keep a host available.
- [Updating LibraOS Next](./updating.md): install a new release.
- [Managed policy](./managed-policy.md): configure LibraOS Next for everyone on a machine.

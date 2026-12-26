# LibraOS Next

An IDE for working with coding agents. Chat with an agent, work on a project with it, and hand tasks to workers that [LibraOS Engine](https://github.com/libraos/engine) runs, each with a goal, acceptance criteria, a check and a budget.

The app is free and bring-your-own-key: it includes no model access and uses the agent accounts and keys you already have. It runs on macOS, Windows and Linux.

<<<<<<< HEAD
![A project thread with its branch, changes, background tasks and LibraOS Engine workers beside the conversation](agentd/design/shots/session-panel.png)
=======
<p align="center">
  <a href="https://t3.codes/download"><strong>Download</strong></a> ·
  <a href="https://apps.apple.com/us/app/t3-code-remote-claude-more/id6787819824">iOS</a> ·
  <a href="https://play.google.com/store/apps/details?id=com.t3tools.t3code">Android</a> ·
  <a href="https://app.t3.codes">Web</a> ·
  <a href="./docs/README.md">Docs</a> ·
  <a href="https://discord.gg/jn4EGJjrvv">Discord</a>
</p>

<p align="center">
  <a href="https://t3.codes">
    <img src="./.github/readme/hero.webp" width="100%" alt="T3 Code on desktop with a finished Claude thread, next to the phone app asking to approve a command from Codex" />
  </a>
</p>

T3 Code runs the coding agents on your machine and gives them one fast interface. Start a thread at your desk, then approve the next step from your phone.

It works with Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, GitHub Copilot, and any [ACP](./docs/user/providers-acp.md) agent. If an agent is set up on your computer, T3 Code can control it.

## What you get

- **Your subscriptions.** T3 Code does not resell tokens. It drives the agents you are already signed in to.
- **Every agent in one place.** Change models in the middle of a thread. Let Claude hand a task to Codex.
- **Desktop, web, and phone.** One server, and every client shows the same threads. There are apps for iOS and Android.
- **Remote ready.** Run agents on any machine. Connect over your local network, Tailscale, or [T3 Connect](./docs/user/remote-access.md).
- **Git built in.** Each thread can work in its own worktree. Review the diff, then commit, push, and open a pull request with one button.
- **Fast.** Performance is a feature here. We measure it, and we treat a dropped frame as a bug.
- **Open.** Source code is MIT licensed. If you don't like something, fork it under your own branding (see [Trademarks and forks](#trademarks-and-forks)).
>>>>>>> upstream/main

## Install

Download the installer for your system from the [releases page](https://github.com/libraos/next/releases). LibraOS Engine and its Skills come inside.

| System                | File                                            |
| --------------------- | ----------------------------------------------- |
| macOS (Apple silicon) | `LibraOS-Next-…-arm64.dmg`                      |
| macOS (Intel)         | `LibraOS-Next-…-x64.dmg`                        |
| Windows (x64)         | `LibraOS-Next-…-x64.exe`                        |
| Linux (x64)           | `LibraOS-Next-x86_64.AppImage` or `…-amd64.deb` |

From 0.4.0, the macOS app is notarized by Apple and the Windows installer is signed by Nebula Nova, Inc. Windows SmartScreen may still warn for a while after a release: check that it names Nebula Nova, Inc., then choose **More info → Run anyway**. Linux builds are not signed; check them against `SHA256SUMS`. The [install guide](./docs/user/install.md) covers checksums, older releases and the `lnext` command.

## Connect an agent

The first run lists Claude Code, Codex, opencode and more, and says what each needs: **Install**, **Sign in** or **Turn on**. Use any of these, and mix them:

- **A subscription you already have**, such as Claude Pro or Max, or a ChatGPT plan.
- **An API key or another provider**, set the way that agent documents. A second instance in **Settings → Providers** keeps a key apart from your main login. See the guides for [Claude](./docs/user/providers-claude.md), [Codex](./docs/user/providers-codex.md) and [opencode](./docs/user/providers-opencode.md).
- **LibraOS Gateway**: choose **Sign in** beside LibraOS on the welcome page, then approve in the browser. Its Pi agent needs nothing installed. Usage is pay as you go, and workers can then take dollar budgets. To paste a [Console](https://console.libraos.com/api-keys) key instead, open **Use an API key or custom gateway** and choose **LibraOS Gateway**.

Chat and Code need one connected agent and no LibraOS account.

## What you can do

- **Chat or Code.** Code puts the project's files, branch and changes beside the conversation.
- **Hand a task to a worker** with a goal, acceptance criteria, a check and a budget, on this machine or in Cloud Workers.
- **Follow the work** in the session panel: background tasks with live output, and every running worker.
- **Review the result** in the diff viewer.
- **See LibraOS Engine's state**: checks, approvals waiting on you, workers and team nodes.

![A task with its goal, criteria, check and budget](agentd/design/shots/hand-to-worker.png)

## Cloud Workers

A worker can run on a LibraOS cloud machine instead of yours. Tick **Run in the cloud** in **Hand to a worker**, and the task uses that machine's resources while you keep working.

- **Set up.** Sign in to LibraOS on the welcome page. That installs this device's Cloud Workers key, with nothing to copy. If you signed in before 0.5.2, choose **Turn on Cloud Workers** on the LibraOS Engine page and approve once in the browser.
- **Repository.** The checkout's origin must be a GitHub repository with the LibraOS GitHub App installed. The dialog links to the install page.
- **Result.** A cloud task delivers a branch in that repository, which you open with **Review changes**. It cannot open or comment on issues or pull requests, or reach other repositories.
- **Cost.** A cloud task always takes a dollar cap, and is paid from your LibraOS credit or plan. **Usage Limits** shows what is left.

The [workers guide](./docs/user/workers.md) covers tasks, budgets and what workers may do without asking.

## Run from source

You need LibraOS Engine on `PATH` and [Vite+](https://viteplus.dev/guide/) (`curl -fsSL https://vite.plus | bash`). Then:

```sh
vp i
vp run dev           # or: vp run dev:desktop
```

The [development runbook](./docs/operations/00_development.md) covers ports and remote access. [agentd/design/build.md](./agentd/design/build.md) covers building and releasing the installers.

## Contributing

Read [AGENTS.md](./AGENTS.md) first. Design notes are in [agentd/design](./agentd/design), and upstream merges follow [agentd/UPSTREAM.md](./agentd/UPSTREAM.md).

## Licence

[MIT](./LICENSE). Based on [T3 Code](https://github.com/pingdotgg/t3code).

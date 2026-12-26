# FAQ

## What is LibraOS Next?

LibraOS Next is an open-source interface for coding agents installed on your computer or server. LibraOS Engine owns tasks, approvals and worker state. The app displays that state and drives agent tools. It calls a model API itself only if you add a [text generator](./text-generation.md) for titles and commit messages.

<<<<<<< HEAD
Use Claude Code, Codex, Cursor, OpenCode, Google Antigravity, Kiro, Pi, Muse Code, fx, or an [ACP agent](./providers-acp.md). See [Provider setup](./install.md#providers).
=======
Bring your own: Claude Code, Codex, Grok Build, OpenCode, Google Antigravity, Kiro, Pi, Muse Code, fx, GitHub Copilot, or any [ACP agent](./providers-acp.md). See [Provider setup](./install.md#providers). (Longer read: [What is a harness?](https://t3.gg/blog/post/what-is-a-harness))
>>>>>>> upstream/main

## Can I use my existing subscription?

Yes. Install and authenticate the provider on the host machine. Separate work and personal provider instances are supported; each uses its own agent configuration. See [Claude](./providers-claude.md) and [Codex](./providers-codex.md).

## How much does LibraOS Next cost?

The source is free under the [MIT License](../../LICENSE). Your agent or model provider charges separately. See [Install](./install.md) for fork builds and [TRADEMARK.md](../../TRADEMARK.md) for upstream trademark restrictions.

## How do I connect remotely?

Run `lnext up` on the machine that runs your agents, then pair another device using a reachable LAN, Tailscale, SSH, or self-managed HTTPS address. The host must stay awake. See [Remote access](./remote-access.md) and [Background service](./background-service.md).

## Is there a mobile app?

The repository includes iOS and Android clients. LibraOS Next does not use the upstream app stores or hosted account service. See [Install](./install.md) for the supported distribution options; a remote browser also works.

## Can I use an API key or a custom gateway?

Yes. Configure the agent that uses the key in **Settings → Providers**, or use a [custom gateway](./welcome-page.md#api-keys-and-gateways). Model access stays in that agent, except a [text generator](./text-generation.md) you add, which sends the short text it writes from (such as a diff for a commit message) to that API. See [OpenRouter for Claude](./providers-claude.md#openrouter-and-local-routers).

## Does my code leave my machine?

<<<<<<< HEAD
Code and prompts go from the host to your chosen agent provider. Remote clients use the connection you configure. Product telemetry and feedback delivery are off by default; see [Product usage data](./telemetry.md).

## Why is my provider not showing up?

Install and sign in to its CLI on the **server machine**, then check its `PATH`. Use `codex login` or `claude auth login` there, and set **Binary path** in **Settings → Providers** if needed.

## Worktrees are eating my disk. How do I clean them up?

Use automatic cleanup or **Delete now** in **Settings → Worktrees → Cleanup**. See [Storage cleanup](./project-settings.md#storage-cleanup).

## Does it work on Windows, Mac, and Linux?

The desktop and server code supports all three. Available fork builds are listed in [Install](./install.md). Windows agents can also run in WSL.
=======
Since v0.1.7, Claude in T3 Code drains your 5-hour limit at the same rate as Claude Code directly (an earlier Anthropic Agent SDK discrepancy has been resolved). If you still see it, [update T3 Code](./updating.md) on the machine running your agents.

## How do I use T3 Code remotely?

Your agents run wherever the T3 Code server runs (desktop, server, or VPS). Run `t3 up` on that machine and connect via T3 Connect, LAN, Tailscale, or [app.t3.codes](https://app.t3.codes). See [Remote access](./remote-access.md).

## How do I use T3 Code on my phone?

Install the [iOS](https://apps.apple.com/us/app/t3-code-remote-claude-more/id6787819824) or [Android](https://play.google.com/store/apps/details?id=com.t3tools.t3code) app and connect it to your computer with T3 Connect or a pairing link. The phone is a remote control—your host computer runs the agents and must stay on. See [Mobile app](./install.md#mobile-app) and [Remote access](./remote-access.md).

## Why does T3 Connect keep disconnecting?

Open **Settings → Environments**, select the machine, and choose **Details**—the first failed check identifies the cause. See [T3 Connect troubleshooting](./t3-connect-troubleshooting.md). Tailscale also works great as a direct fallback.

## Will I get banned for using my subscription?

No. T3 Code stays within the TOS of Claude Code, Codex, Google Antigravity, Grok Build, and official ACP bindings.

## Can I add a bunch of accounts for one provider?

T3 Code intentionally does not include an automatic multi-account switcher to avoid risking provider TOS bans. Adding a separate work/personal account is supported ([Codex](./providers-codex.md#use-multiple-accounts), [Claude](./providers-claude.md#multiple-accounts-and-presets)). For larger pools managed externally (e.g. via [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)), T3 Code can display pooled limits under Usage ([Connect a hub](./usage.md#connect-a-cliproxyapi-hub)).

## Can I use an API key or OpenRouter instead of a subscription?

Yes. Add another provider instance in **Settings → Providers** with its own environment variables and endpoint (your subscription setup stays untouched). See [OpenRouter for Claude](./providers-claude.md#openrouter-and-local-routers) and [Providers](./install.md#providers).

## Does T3 Code support local models?

No. T3 Code focuses on frontier coding agents.

## Does my code go to T3 servers?

No. Code and prompts go directly from your machine to your chosen provider. With T3 Connect, traffic travels over a Cloudflare tunnel (`cloudflared` on your machine); T3's relay coordinates the link without proxying your HTTP/WebSocket sessions.

By default, T3 Code sends usage events with hashed IDs, provider and model names, token counts and timings. A custom model name is replaced by a label. Connection diagnostics are also on. Choose **Off**, **Minimal** or **Full** in **Settings → General → Privacy & telemetry** in the web or desktop app, or set `T3CODE_TELEMETRY_ENABLED=false` or `DO_NOT_TRACK=1` on the host. The mobile app's own crash reports and connection traces have separate switches in **Settings → About T3 Code → Diagnostics**. See [Product usage data](./telemetry.md).

## Worktrees are eating my disk. How do I clean them up?

Enable automatic cleanup in **Settings → Worktrees → Cleanup**, or run **Delete now** in **Settings → Maintenance → Cleanup**. See [Storage cleanup](./project-settings.md#storage-cleanup).

## Is there voice input?

Yes—on-device speech on iOS, Android, and macOS 26+ desktop, or via a paired environment on web/desktop/mobile. See [Voice input](./voice-input.md).

## Does it work on Windows, Mac, and Linux?

Yes, all three (desktop app and CLI). Note: there is no standalone `t3` binary for Intel Macs (use the desktop app there), and Windows users can also run agents inside WSL. See [Install](./install.md).

## Why is my provider not showing up?

Usually the provider CLI is not installed, not signed in, or not on the `PATH` of the **server machine** (especially with version managers). Authenticate on the server machine first (e.g. `codex login` or `claude auth login`) and set **Command** in **Settings → Providers** if needed.
>>>>>>> upstream/main

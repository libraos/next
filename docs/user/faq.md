# FAQ

## What is LibraOS Next?

LibraOS Next is an open-source interface for coding agents installed on your computer or server. LibraOS Engine owns tasks, approvals and worker state. The app displays that state and drives agent tools; it does not call model APIs itself.

Use Claude Code, Codex, Cursor, OpenCode, Google Antigravity, Kiro, Pi, Muse Code, fx, or an [ACP agent](./providers-acp.md). See [Provider setup](./install.md#providers).

## Can I use my existing subscription?

Yes. Install and authenticate the provider on the host machine. Separate work and personal provider instances are supported; each uses its own agent configuration. See [Claude](./providers-claude.md) and [Codex](./providers-codex.md).

## How much does LibraOS Next cost?

The source is free under the [MIT License](../../LICENSE). Your agent or model provider charges separately. See [Install](./install.md) for fork builds and [TRADEMARK.md](../../TRADEMARK.md) for upstream trademark restrictions.

## How do I connect remotely?

Run `lnext up` on the machine that runs your agents, then pair another device using a reachable LAN, Tailscale, SSH, or self-managed HTTPS address. The host must stay awake. See [Remote access](./remote-access.md) and [Background service](./background-service.md).

## Is there a mobile app?

The repository includes iOS and Android clients. LibraOS Next does not use the upstream app stores or hosted account service. See [Install](./install.md) for the supported distribution options; a remote browser also works.

## Can I use an API key or a custom gateway?

Yes. Configure the agent that uses the key in **Settings → Providers**, or use the fork's [custom gateway](./providers-claude.md#openrouter-and-local-routers). Model access stays in that agent. See [OpenRouter for Claude](./providers-claude.md#openrouter-and-local-routers).

## Does my code leave my machine?

Code and prompts go from the host to your chosen agent provider. Remote clients use the connection you configure. Product telemetry and feedback delivery are off by default; see [Product usage data](./telemetry.md).

## Why is my provider not showing up?

Install and sign in to its CLI on the **server machine**, then check its `PATH`. Use `codex login` or `claude auth login` there, and set **Binary path** in **Settings → Providers** if needed.

## Worktrees are eating my disk. How do I clean them up?

Use automatic cleanup or **Delete now** in **Settings → Worktrees → Cleanup**. See [Storage cleanup](./project-settings.md#storage-cleanup).

## Does it work on Windows, Mac, and Linux?

The desktop and server code supports all three. Available fork builds are listed in [Install](./install.md). Windows agents can also run in WSL.

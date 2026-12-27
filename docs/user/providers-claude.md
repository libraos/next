# Claude

LibraOS Next drives your Claude Code installation, login, skills, and plugins.

## Set up Claude Code

Click **Set up** next to Claude Code on the Welcome page, or open Claude Code in **Settings → Providers**. LibraOS Next installs Claude Code with Anthropic's installer if it is missing, then starts Claude Code's own sign-in.

- Sign-in happens at claude.ai in your browser. LibraOS Next never asks for your Claude password.
- **Another device**: claude.ai shows a code after you sign in. Paste it into LibraOS Next.
- **Sign-in method**: Choose **Claude subscription** or **Anthropic Console**.
- You can still run `claude auth login` yourself. See [provider setup](./install.md#providers).

## Multiple accounts and presets

Isolate separate Claude accounts or router presets with distinct `CLAUDE_CONFIG_DIR` directories:

```bash
mkdir -p ~/.claude_personal
CLAUDE_CONFIG_DIR=~/.claude_personal claude auth login
```

Add a second Claude instance with **Add provider** in **Settings → Providers**, pointing **Config folder** to `~/.claude_personal` (leave empty for the default directory). Always use `CLAUDE_CONFIG_DIR` rather than `HOME` so system keychain paths stay intact.

- Existing threads can only switch between Claude instances sharing the same config directory.
- Put API keys and endpoint overrides in **Environment variables** (not **Launch arguments**).
- Paths in `--settings` and `--append-system-prompt-file` expand `~` to the server's home directory; other relative paths resolve from the thread's workspace.

## Compact long conversations

- **Auto-compact threshold**: Set **Auto-compact after** (`100000`–`1000000` tokens) in the Claude instance settings to trigger summarization earlier without changing the model's context window.
- **Background compaction** in **Settings → Labs** lets LibraOS Next prepare a summary on a copy of the conversation. Each summary [counts toward Claude usage](https://code.claude.com/docs/en/settings-reference#precomputecompactionenabled), even if you never use it. Set `"precomputeCompactionEnabled": false` in Claude's settings to skip background summaries while keeping automatic and manual compaction. While a server the agent started is running, such as a dev server or a database, Claude compacts the conversation in place, because switching to the copy would stop that server.
- **Manual compaction**: Send `/compact` in chat.
- **Idle compaction (>200k tokens)**: Configure **Settings → Providers → Advanced → Compact idle threads** (overridable per instance):
  - **When you return** (default): Shows a **Compact** chip next to Send once Claude's prompt cache expires (~1 hour on subscriptions, 5 min on API/Bedrock/Vertex). Click it to switch to **Keep** if you want full history.
  - **Before the cache expires (beta)**: Automatically sends `/compact` shortly before the cache expires while history is still cached (falls back to **When you return** if missed).
  - **Never**: Disables idle compaction prompts.
  - **Scheduled tasks**: After a task continues a thread, LibraOS Next sends `/compact` right away when the next scheduled run in the same conversation comes after the cache expires. Runs started by a webhook do not trigger this. **Never** turns this off.

## Steering, usage limits, and tasks

- **Steering**: When you steer, LibraOS Next immediately asks Claude to move eligible shell commands and subagents to the background. Claude can then read your message while the work continues. Other tools may need to finish first. If Claude exits or drops the message, LibraOS Next queues it for the next turn.
- **Usage limits**: Mid-turn limit hits display the window and reset time; Claude holds the turn until reset, or you can stop and resume later.
- **Task lists**: Add `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` in the instance's **Environment variables** to show Claude's task list progress in web and desktop threads.
- **Auto mode**: Uses Claude Code's native auto mode (disabled if `disableAutoMode` is set in Claude's managed, user, or project settings). See [Permission modes](./permission-modes.md).

## Skills and MCP sign-in

- **Skills**: Loaded from `<CLAUDE_CONFIG_DIR>/skills`, the project's `.claude/skills` (config dir wins on name collisions), and enabled Claude plugins (e.g. `plugin:review`). Invoke via `$`. Send `disable-model-invocation` skills one per message.
- **MCP OAuth**: When a Claude MCP server needs sign-in, open **Settings → Tools**, select **Sign in** next to the server, approve in your browser, and paste the final redirect URL into LibraOS Next (**Finish sign-in**). Connectors added on `claude.ai` authenticate there instead.

## Claude in Chrome

When the [Claude in Chrome extension](https://code.claude.com/docs/en/chrome) is installed in a common Chrome, Edge, Brave, or other Chromium browser profile on the machine that runs Claude, new Claude sessions start with Claude in Chrome on. Ask Claude to use your browser when a task needs your signed-in sites. Claude still uses LibraOS Next's own browser for normal preview work.

- You need a direct Anthropic `/login` plan. The extension must be on and signed in to the same Claude account. Claude Code keeps Chrome off for API keys, `setup-token`, Bedrock/Vertex, WSL, and organizations that block it. The first connection can ask you to restart your browser.
- LibraOS Next looks for the extension only on the machine that runs Claude. Claude Code picks the browser it connects to.
- If LibraOS Next does not find your browser profile, add `--chrome` to **Launch arguments**.
- To turn it off, add `--no-chrome` to **Launch arguments**. You can also set `CLAUDE_CODE_ENABLE_CFC=0` in the instance's **Environment variables** or in your user or managed Claude settings. Or turn off **Enabled by default** in Claude Code's `/chrome` menu.
- Turning off **Settings → Browser → Agent browser access** only stops LibraOS Next from turning it on automatically. Your explicit Claude in Chrome settings still apply. Project settings cannot turn it on.
- Claude acts on sites under your normal Claude permissions. Your permission mode and rules decide when it asks first.

## LibraOS Gateway

Signing in to LibraOS, or pasting a LibraOS key, adds a **Claude Code · LibraOS** agent that sends Claude Code's requests through LibraOS Gateway (`https://api.libraos.com`). Its model picker lists only the models your key allows. Signing out or disconnecting LibraOS Gateway removes the agent and the key.

- **Which key Claude sends**: While LibraOS Next holds a LibraOS key, any Claude instance whose `ANTHROPIC_BASE_URL` is LibraOS Gateway sends that key, even if its variables or Claude's own `settings.json` name another one. Chat, the model picker and status checks all use it, so the picker shows what chat can run. To send another key there, disconnect LibraOS Gateway first.
- **Settings your organization manages win**: If Claude's managed settings name a key, Claude sends that key. If they choose another endpoint, Claude goes there without your LibraOS key.
- **No models, or chat refused**: When managed settings run a policy helper, or settings your organization's server sent set an endpoint or key, LibraOS Next can't tell where Claude will send requests. It then sends LibraOS Gateway no key, and the agent lists no models. Use a Claude instance with its own config directory, or ask your administrator.

## OpenRouter and local routers

Create a separate Claude instance with its own config directory (e.g. `~/.claude_openrouter`, after running `/logout` if it had a cached Anthropic login) and set **Environment variables**:

| Variable               | Value                                    |
| ---------------------- | ---------------------------------------- |
| `ANTHROPIC_BASE_URL`   | `https://openrouter.ai/api`              |
| `ANTHROPIC_AUTH_TOKEN` | Your OpenRouter API key (mark Sensitive) |
| `ANTHROPIC_API_KEY`    | Explicitly empty                         |

Add unlisted OpenRouter models via **Add custom model** in the instance settings. See the [OpenRouter Claude Code guide](https://openrouter.ai/docs/cookbook/coding-agents/claude-code-integration) or [Claude Code Router](https://github.com/musistudio/claude-code-router) for local router setup.

A Claude instance whose `ANTHROPIC_BASE_URL` points anywhere other than Anthropic's API or LibraOS Gateway shows a **Third-party** badge on its models in the model picker and a **Third-party endpoint** badge in its settings. The badge only says where requests go: LibraOS Next does not yet check that the endpoint really serves Claude, and a relay can serve another model under a Claude name.

**CLIProxyAPI**: To keep Claude's prompt cache working through a [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) hub:

1. Add `agentd-next` to `upstream.claude.header-defaults.native-entrypoints` in the hub's config. Without it, the hub rewrites LibraOS Next's requests, and a thread can write most of its conversation to the cache again.
2. Then add `ENABLE_PROMPT_CACHING_1H=1` to the Claude instance's **Environment variables**. Without it, the cache lasts 5 minutes instead of 1 hour.

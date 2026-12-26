# MCP servers and skills

LibraOS Next can add MCP servers to the agent sessions on an environment and hide skills from its
agents. Add, edit and remove servers in **Settings → Tools**, or ask an agent to add one: it asks you
for any key in a private card. Either way, a value marked **Secret** goes to LibraOS Next's secret store,
never into settings.json. You can also edit the environment's `<libraos-home>/userdata/settings.json`
(`~/.agentd-desktop/userdata/settings.json` by default) yourself. LibraOS Next reads the file as soon as it's saved.
Agent sessions get the change when they next start.

> Note: The agent tools that add servers and ask for keys (`mcp_server_update` and
> `request_secret`) are off by default, so asking an agent works only on an environment with
> `"enableAgentOrchestrationTools": true` in that settings.json. Settings → Tools and the file
> are not affected.

**Found in your agents** in Settings → Tools lists the servers Claude, Codex, Grok Build, Kiro,
Antigravity and fx load from their own config files on that environment. **Add** copies one
into LibraOS Next's list, so every agent gets it. `${NAME}` references come along; keys and other values
written into the agent's config don't, so the form asks for them again. LibraOS Next never changes those
files. A server that signs in with OAuth needs signing in again in LibraOS Next.

If the file isn't valid JSON or holds a value LibraOS Next can't read, LibraOS Next runs on default settings
until the file is fixed. The server log says what it couldn't read.

## MCP servers

Servers go under `mcpServers`, keyed by name. A name starts with a lowercase letter and uses only
lowercase letters, digits, `-` and `_`, up to 48 characters. Otherwise the JSON from a server's docs
works as written. Never put a key or token in this file. Name an environment variable instead, as
`${NAME}`, `${NAME:-default}` or `${env:NAME}`:

```json
{
  "mcpServers": {
    "playwright": { "command": "npx", "args": ["@playwright/mcp@latest"] },
    "github": {
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": { "Authorization": "Bearer ${GITHUB_TOKEN}" }
    }
  }
}
```

LibraOS Next fills in variables when an agent session starts, from the environment LibraOS Next runs in. On
macOS and Linux it also reads them from your login shell, so an `export` in your shell profile works
for the desktop app too. A server that names a variable that isn't set is left out of the session,
and the server log says which variable.

A key an agent saved shows in the file as an empty value with `"valueRedacted": true`. Leave that
line as it is to keep the key. Keys are stored under the server's name, so after renaming a server,
ask an agent to set its keys again. LibraOS Next reads a value you write as written: a key typed into the
file reaches the server as written. Header values and OAuth client secrets show hidden in the app,
and the next settings save moves them to the secret store.

Most servers that sign in with OAuth need nothing more: the first agent session that uses one shows
a notice with a **Sign in** button. Some, such as Google's, only accept a client you registered with
them yourself. In Settings → Tools, edit the server and fill in **OAuth client**, or give that
client's ID and secret under `oauth` in the file, the secret as a `${NAME}` variable or saved by an
agent like any other key:

```json
{
  "mcpServers": {
    "gmail": {
      "url": "https://gmailmcp.googleapis.com/mcp/v1",
      "oauth": {
        "clientId": "1234-abc.apps.googleusercontent.com",
        "clientSecret": "${GMAIL_CLIENT_SECRET}"
      }
    }
  }
}
```

To sign a server in once for supported agents, use **Sign in** in Settings → Tools or **Connect** in
Customize → Connectors. Approve access in your browser. When the dialog says it will close by
itself, leave it open while you approve. Use **Page didn’t open after approval?** if you need to
finish by pasting the address instead.

On a phone, with a remote environment, or when an agent runs the sign-in, follow the paste
instructions. After you approve, copy the address your browser goes to, even if it shows an
error page. The address starts with `http://127.0.0.1`. Paste it into LibraOS Next and select
**Finish sign-in**. Closing the dialog leaves the sign-in attempt active until it ends or expires.

The sign-in stays on the computer running LibraOS Next, and agents pick it up when their sessions
start. **Sign out** stops access through that sign-in at once and asks the service to revoke it.
New sessions get the server as configured again.

With **Settings → Labs → MCP gateway** off, servers you haven't signed in to this way reach
agents as configured. Claude and Codex use `oauth` for those servers, and other agents connect
without it. Turn the optional switch on to let LibraOS Next also handle sign-in from agent threads.

Set `"enabled": false` on a server to switch it off without removing it. The names `agentd-next`, `agentd-next-direct`, `t3-code`, and
`t3-code-direct` are reserved by LibraOS Next's own servers.

These servers come on top of the ones each agent loads from its own config, which LibraOS Next never
edits. Claude, Codex, OpenCode and the ACP agents (such as Kiro and Antigravity) get
them. An ACP agent that doesn't support URL servers gets only the command ones, plus the servers
LibraOS Next signed in to. OpenCode 1.x gets
them only when LibraOS Next starts the OpenCode server, not on one set by URL. Muse Code and Pi aren't
supported yet.

## Skills

`"disabledSkills": ["grill-me"]` hides those skills from agents on the environment. Use each skill's
exact name. Only Claude, Codex and OpenCode apply it; other agents have no way to hide one skill, so they
can still use it.

## Per project

Ask an agent to add a server for one project only, or to switch one off there. Select the project
in **Settings → Tools** to see the servers it adds, sign in to or out of one, or remove it. In the
file, `projectSettingsOverrides`, keyed by project id, changes these for one project:

```json
{
  "projectSettingsOverrides": {
    "<project id>": {
      "mcpServers": {
        "linear": { "enabled": false },
        "tracker": { "command": "tracker-mcp" }
      },
      "disabledSkills": { "grill-me": false, "prepare-pr": true }
    }
  }
}
```

A server with a command or URL is added to the project, replacing an environment server of the same
name. One with only `"enabled"` switches an environment server off or on for the project. Under
`disabledSkills`, `true` hides a skill in the project and `false` brings back one the environment
hides.

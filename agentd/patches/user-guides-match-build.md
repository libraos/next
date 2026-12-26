# User guides say what our build does (libraos/docs#76)

Fifteen guides in `docs/user/` are about to be published on the docs site (libraos/docs#76). Each
was read against this repository's code at 0.7.2 for what our build hides, renames or does not
ship. Docs only; no code changes. `diffs.md` and `terminal.md` needed nothing. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

## Upstream files changed

- `docs/user/install.md`: macOS updates install themselves from 0.4.0 (as `updating.md` says); the
  `lnext` command's earlier names are `agentd-next` and `t3`, not `lnext` itself.
- `docs/user/faq.md`: the custom gateway link goes to the welcome page's section on gateways, and
  "the fork's" is gone, since the published page has no fork to refer to.
- `docs/user/welcome-page.md`: one "AgentD Next" left from before the rename.
- `docs/user/thread-sidebar.md`: grouping by project is on by default on web and desktop and is. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  called **Group sessions by project** there (patch 7); the picker note follows; scheduled tasks
  and delegated tasks are off (`agentdProductProfile.ts`), so both mentions are gone; thread group
  tools are offered to outside agents, not to a thread's agent by default (patch 6).
- `docs/user/composer.md`: model mentions no longer cite delegation, which is off. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/permission-modes.md`, `docs/user/source-control.md`, `docs/user/remote-access.md`: See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  the agent tools for pull requests, issues and threads are off by default (patch 6). Each says so
  where it describes them; `source-control.md` and `remote-access.md` name the setting that turns. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  them on, and `source-control.md` names its file for both server homes (`~/.agentd-desktop`, and. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  `~/.t3` on an SSH host).
- `docs/user/browser.md`: the browser is in project threads only (patch 81), and by default the. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  right panel opens on it when an agent uses it (patch 89).
- `docs/user/providers-claude.md`: **Do it in a terminal instead** is in no build of ours. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/providers-codex.md`: **Manage usage** is ChatGPT's usage, not LibraOS credits. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/providers-opencode.md`: opencode is on by default here (patch 11); the mobile button. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  is **Refresh providers**.
- `docs/user/remote-access.md`: `lnext up` and the SSH runner need a release mirror (patch 4, See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  libraos/next#552), and the SSH runner installs to `~/.t3/runtime`; the phone app is not in the
  stores yet, and its browser fallback pairs only on this computer's network (release builds set no
  `VITE_HOSTED_APP_URL`); **Sign in to LibraOS** is under **Settings → Environments**; the scheduled tasks
  sentence and the hosted relay's `relay:configure` scope are gone; the empty Troubleshooting
  heading left by patch 233 is gone.

## Our own file changed

- `docs/user/workers.md`: Cloud Workers are linked in **Settings → Workers → Cloud Workers**
  (patch 433); three "Core" are "LibraOS Engine".

## The second batch (libraos/docs#76)

Thirty-eight more guides are published. Each was read against the code the same way. With
`enableAgentOrchestrationTools` off (patch 6), a thread's agent is offered only the media,
preview, device and HTML tools, so several guides now say where an agent tool is off.

- `docs/user/tools.md`: the agent tools that add MCP servers and ask for keys. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  (`mcp_server_update`, `request_secret`) are off by default (patch 6); a note names the setting.
- `docs/user/appearance.md`: the agent's theme tool is off by default (patch 6); "Ask an agent"
  names the setting, and the background-image line links to it.
- `docs/user/text-generation.md`: titles and commit messages can also come from a model API added
  under **Settings → Providers → Text generators**, so "does not connect directly to model APIs"
  is gone.
- `docs/user/subagents.md`: the agent pull request tools are off by default (patch 6), so PR. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  watching applies once they are on.
- `docs/user/portable-handoffs.md`: the thread-reading tool that recovers omitted history is off
  by default with the other thread tools (patch 6).
- `docs/user/thread-migration.md`: the desktop app imports nothing from a V1 profile
  (`V1_PROFILE_NAMES` is empty); the agent reads omitted history only with its thread tools on.
- `docs/user/providers-antigravity.md`: the Welcome page lists Antigravity under **More agents**, See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  off by default; **Set up** finishes in Settings.
- `docs/user/providers-pi.md`: installing Pi is optional; the app ships Pi (patch 203). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/outside-agents.md`: a thread's agent gets `create_threads`, `request_secret` and. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  `worktree_handoff` only with the setting on (patch 6); guest events are gone, since guest links
  are off.
- `docs/user/background-service.md`, `docs/user/cli.md`: `lnext up`, `lnext service install` and. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  `lnext update` need a release mirror (patch 4, libraos/next#552); the install link goes to a
  heading that exists; `lnext install` only puts this version on the `PATH`.
- `docs/user/updating.md`: the server's release lookup is for the npm package `t3`; a setting that
  differs between environments shows **Mixed across selected environments**.
- `docs/user/diagnostics.md`, `docs/user/open-source-licenses.md`: links go to headings that exist;
  the phone's paths are under **Settings → About**.
- `docs/user/telemetry.md`: the desktop app checks `libraos/next` releases on its own; signed in to
  LibraOS with remote access on, the server tells the Console each thread's titles, model and
  state for the phones, and a signed-in phone registers with the Console (patch 501).
- `docs/user/triage.md`: `lnext triage`, not `npx lnext triage` (there is no npm package); no triage
  repository by default (patch 3), so the agent hands you the issue text unless
  `LIBRAOS_NEXT_TRIAGE_REPOSITORY` is set.
- `docs/user/managed-policy.md`: `browserCookieImport` is accepted but changes nothing (patch 399). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Not published, and unchanged: `default-browser.md` (a link from another app opens a new chat, and
since patch 81 a chat does not show the browser), and `secrets.md` with its two 1Password guides
(Settings → Secrets needs `T3CODE_FEATURE_FLAGS=secret_providers`, which no build of ours sets).

## In a sync

Take upstream's text for these guides, then check the lines above still hold: upstream will keep
describing scheduled tasks, delegation and its agent tools as on.

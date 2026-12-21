# 360: a switch for MCP app views, per environment

Issue #360 asks Next to render read-only MCP Apps views from tool results. Upstream already
renders them (Claude and Codex threads, web, desktop and mobile; `McpAppFrame`, `McpAppWebView`).
This step adds what #360 asks of Next beyond that: a per-environment switch to turn views off,
separate from each plugin's and connector's own switch.

Setting: `enableMcpAppViews` in server `settings.json`, default `true`. Off:

- The server does not serve a view's HTML (`renderIntent: "mcp-app"` assets answer 404), also
  from a signed URL a client got earlier, so no client can load the frame
  (`apps/server/src/agentd/mcpAppViews.ts`).
- The web timeline shows one line instead of the frame; the tool's text result stays in the work
  log (`apps/web/src/components/agentd/McpAppViews.tsx`). Mobile does the same in the thread feed
  and the full-screen view (`apps/mobile/src/features/agentd/McpAppViewGate.tsx`).
- The switch is at the top of Customize, Connectors (needs maintain access, as the pane does).

## A view's plugin (web)

A plugin gives its MCP servers to agents under the manifest's own names, so a view's server name
finds the plugin in the agentd plugin listing for the thread's project
(`apps/web/src/components/agentd/mcpAppViews.logic.ts`). While that plugin is on, the view carries
a line naming it and its source (Official, private catalogue or Local). While it is off, the view is
not mounted and a line says so. A view from a server no plugin gave (a connector the user added) is
shown as before. Until the listing loads, or when it cannot be read, the view is shown unlabelled.
The UI does this, not the server: an earlier view's asset is still served while its plugin is off.

## Upstream files changed

- `packages/contracts/src/settings.ts`: one `ServerSettings` field, default on, and the same key. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  in `ServerSettingsPatch` so the switch can write it (settings scope, as other settings).
- `apps/server/src/http.ts`: the asset route refuses an MCP app asset while views are off (one. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  import, one condition).
- `apps/web/src/components/chat/TimelineAssistantRows.tsx`: `McpAppTimelineRow` wraps the frame. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  in `McpAppViewGate` and passes it the thread and the view's server.
- `apps/web/src/i18n/translations/*.json`: the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/threads/ThreadFeed.tsx`, `McpAppFullscreenScreen.tsx`: `ThreadMcpApp`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  wrapped in `McpAppViewGate`.
- `apps/mobile/vite.config.ts`: the gate's test in the react test list. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/i18n/translations/*.json`: the line, same key and text as web. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

## Open

- No row in Settings search, and no mobile settings toggle.
- The rest of #360: a panel beside the chat instead of inline; a removed (uninstalled) plugin's
  views, as the listing has no servers for it; mobile's plugin label and plugin gate; the server
  refusing a turned-off plugin's assets; opencode threads (no MCP app capture in its adapter); and
  the outreach pilot views (other repositories).

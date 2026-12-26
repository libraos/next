# 512 — Workspaces on the phone's LibraOS Engine screen (#512)

The phone's LibraOS Engine screen for a computer lists that computer's workspaces: name, state,
repository and spending (the day's or month's against its limit, else what the gateway reports).
**Open** on a running workspace asks the computer for the workspace's SSH terminal
(`agentd.workspaceSession`) and shows it in the phone's terminal screen; any other state says why it
can't be opened. **Save** (`stop`) and **Wake** appear exactly where the web's `workspaceActions`
offers them. There is no Remove and no new workspace on the phone: both delete or start billing
for a machine and stay on the computer. A workspace opened from another computer shows no actions
and says so. An Engine without workspaces, a list that failed, and a connection without read
permission each have their own message; a connection that can read but not act or open is told
what it can't do. The list polls Engine's cached view at the web's interval while the screen is
open.

Providers: workspaces are LibraOS Engine's, not an agent's; nothing here differs for Claude Code,
Codex, opencode or Pi.

Ours (no upstream counterpart):

- `packages/client-runtime/src/agentd/workspaces.ts` (+ test) — `workspaceBudget`, `workspaceActions`, `workspaceCanOpen`, `workspacePollMs`, moved from `apps/web/src/components/agentd/workspaces.logic.ts` so web and phone share one rule.
- `apps/web/src/components/agentd/AgentdPageWorkspaces.tsx` — Imports the shared rules.
- `apps/mobile/src/features/engine/workspaces.ts` (+ test) — The phone's view of the list: rows, notes and messages.
- `apps/mobile/src/features/engine/workspaceTerminal.ts` (tested in `workspaces.test.ts`) — The terminal route's stand-in thread and project for a workspace's SSH session.
- `apps/mobile/src/features/engine/EngineWorkspaces.tsx` — The section, Open, Save (with a confirmation) and Wake.
- `apps/mobile/src/features/engine/EngineRouteScreen.tsx` (+ test) — The section below Approvals.

Upstream files changed:

- `packages/client-runtime/package.json` — Exports `./agentd/workspaces`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/terminal/ThreadTerminalRouteScreen.tsx` — Optional `workspace` and `cwd` route params stand in for the thread, so the terminal attaches to the workspace's session at its own cwd; Open new terminal is hidden there, since it would start a shell on the computer, not in the workspace. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/i18n/translations/*.json` — 33 new phone strings (`vp run i18n:generate`), translated in every locale; strings the web already has reuse its wording. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Not done:

- Leaving the terminal screen leaves the computer's SSH session running, as a thread's terminal does; Open again closes it and starts a new one, and Close terminal in the screen's menu ends it.

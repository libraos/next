# Subagents and delegation

Providers can still start their own subagents within a thread. These are read-only in LibraOS Next: message the parent thread to interact, and answer any approval requests there.

LibraOS Next does not offer app-managed task delegation. To hand work off to run independently, use **Hand to a worker** on web or desktop. LibraOS Engine owns the resulting task and its approvals.

## Follow and manage subagents

- **Inspect**: Click a subagent card in the conversation or open **Agents** in the thread to view its timeline.
- **Side panel vs. main view**: On web and desktop, subagents open as a tab in the right panel by default (`Cmd`/`Ctrl`-click or middle-click opens in the main view). Change the default in **Settings → Chat → Open subagents and side chats in**.
- **PR watching**: The agent pull request tools are off by default (see [Source control](./source-control.md)). When they are on, subagents cannot watch pull requests—the parent thread watches PRs instead.

# Subagents and delegation

Providers can still start their own subagents within a thread. These are read-only in LibraOS Next: message the parent thread to interact, and answer any approval requests there.

LibraOS Next does not offer app-managed task delegation. To hand work off to run independently, ask for it in the chat or use **Hand to a worker** on web or desktop. When you ask for workers, background work or several pieces of work in parallel, the agent shows a plan and, once you agree, starts [LibraOS Engine workers](./workers.md#ask-for-several-tasks-at-once) rather than its own subagents. LibraOS Engine owns the resulting tasks and their approvals.

## Follow and manage subagents

- Expand the work duration and select a subagent to see its timeline. Use **Show more** to reveal the remaining agents in place and **Show less** to shorten the list. On mobile, tap the agent count beside the collapsed duration to open **Agents**.
- **Side panel vs. main view**: On web and desktop, subagents open as a tab in the right panel by default (`Cmd`/`Ctrl`-click or middle-click opens in the main view). Change the default in **Settings → Chat → Open subagents and side chats in**.
- **PR watching**: The agent pull request tools are off by default (see [Source control](./source-control.md)). When they are on, subagents cannot watch pull requests—the parent thread watches PRs instead.

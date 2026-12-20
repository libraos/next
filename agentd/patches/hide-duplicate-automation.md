# Keep background work in LibraOS Engine

The shared product profile disables scheduled tasks and app-managed delegation without removing their implementations. The server leaves saved schedules and pending deliveries untouched; Workflows, provider-native subagents, and ordinary thread tools remain separate.

## Upstream files changed

- `apps/mobile/src/Stack.tsx`: Disable all schedule screens and their deep links. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/keyboard/commandPaletteItems.ts`: Exclude the scheduled tasks action from keyboard search.
- `apps/mobile/src/features/keyboard/commandPaletteItems.test.ts`: Verify that the hidden action cannot appear in results.
- `apps/mobile/src/features/settings/components/settings-page-targets.ts`: Exclude schedules from available Settings pages.
- `apps/mobile/src/features/settings/settings-navigation.ts`: Discard direct or remembered navigation to hidden schedule screens.
- `apps/mobile/src/features/settings/settings-search.ts`: Filter schedule results and their launch targets. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/settings/settings-search.test.ts`: Verify that search hides schedules but keeps Engine pages.
- `apps/mobile/src/features/threads/ThreadFeed.tsx`: Preserve historical messages without opening or subscribing to schedules. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/threads/ThreadQueueControl.tsx`: Avoid schedule lookups for queued historical messages. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/mcp/McpHttpServer.ts`: Apply the profile to request middleware and tool discovery; keep known disabled names available for clear refusals. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/mcp/McpHttpServer.test.ts`: Verify tool discovery and direct and proxied refusals in all exposure modes. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/mcp/OrchestratorMcpService.ts`: Report disabled automation capabilities without removing provider catalogs or thread tools. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/mcp/toolkits/orchestrator/tools.ts`: Stop advertising hidden tools in the descriptions of available ones. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/mcp/toolkits/toolSearch/tools.ts`: Stop suggesting schedules as a search target when hidden.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.test.ts`: Verify that Claude sees Engine guidance while retaining available app-thread tools. The paths were removed in [the December 20 sync](sync-2026-12-20.md).
- `apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.test.ts`: Verify Engine guidance for shared Codex sessions and after compaction. The paths were removed in [the December 20 sync](sync-2026-12-20.md).
- `apps/server/src/orchestration-v2/runtimeLayer.ts`: Supply the profile-selected schedule service without changing the shared workflow scheduler. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/provider/AgentContextBudget.test.ts`: Exclude tools the shipped profile does not advertise from the measured budget. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/provider/CodexDeveloperInstructions.test.ts` verifies separate Engine, native subagent and thread guidance with the tool names registered after the December 20 sync.
- `apps/server/src/provider/agentContextBudget.json`: Record the smaller provider prompt and tool catalog budgets. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/scheduledTasks/ScheduledTaskService.interval.test.ts`: Verify that an existing due schedule and pending webhook delivery remain unchanged. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/MessagesTimeline.browser.test.tsx`: Verify that an old prompt stays readable without exposing the saved schedule. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/QueuedRunsControl.browser.test.tsx`: Verify that the shipped profile hides the schedule link from queues. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ThreadAutomationsPanel.permissions.browser.test.tsx`: Keep permission coverage for the opt-in upstream panel.
- `apps/web/src/components/chat/TimelineUserMessageRow.tsx`: Skip the title subscription when schedules are unavailable. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/threadDetailsItems.ts`: Omit Automations even if it was previously enabled in thread details preferences. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/threadDetailsItems.test.ts`: Verify that a saved preference cannot surface the hidden panel. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/settingsScopeNavigation.test.ts`: Verify direct schedule links redirect in the shipped profile. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/settingsSearch.test.ts`: Verify that schedule pages and keywords are absent from search. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/productProfile.ts`: Use the shared schedule flag in both web and desktop renderers. The December 20 sync gives the disabled store links a separate build-time flag.
- `docs/user/README.md`: Remove schedules from the Next feature index.
- `docs/user/managed-policy.md`: Explain the webhook policy for the still-available Workflows feature. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/multi-repo-projects.md`: Remove app-managed delegation from the worktree setup examples. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/outside-agents.md`: Remove delegation from the examples of app-thread-only tools. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/project-settings.md`: Explain what happens to saved schedules and where to create new ones.
- `docs/user/providers-pi.md`: Describe the native Pi extension without suggesting app-managed delegation. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/remote-access.md`: Describe linked-machine thread features without advertising delegated tasks. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/subagents.md`: Distinguish provider-native subagents from Engine worker handoffs. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/thread-sidebar.md`: Remove hidden scheduling and delegation controls from the sidebar guide. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/workflows.md`: Distinguish workflow triggers from independent Engine schedules. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/provider-core/src/server/orchestrationInstructions.ts`: Give provider sessions Engine guidance instead of instructions to invoke hidden tools. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/provider-core/src/server/orchestrationInstructions.test.ts`: Verify that ACP deferred and fallback guidance only advertises available tool families. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/provider-pi/src/server/mcpExtensionSource.test.ts`: Verify that Pi injects the profile-aware prompt while preserving bridge discovery. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/shared/package.json`: Export the shared product profile subpath. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Fork-owned changes: `agentd/UPSTREAM.md`, `apps/mobile/src/features/agentd/productProfile.ts`, `apps/mobile/src/features/agentd/productProfile.test.ts`, `apps/server/src/agentd/AutomationMcpProfile.ts`, `apps/server/src/agentd/ScheduledTaskProfile.ts`, and `packages/shared/src/agentdProductProfile.ts`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

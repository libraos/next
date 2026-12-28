# A task Claude Code's missing trust kept from starting

- `packages/contracts/src/rpc.ts`: declare `agentd.folderTrust`, which says which folder a new project needs trust for, or records the trust the person gave.
- `packages/contracts/src/clientRpcPermissions.ts`: guard `agentd.folderTrust` with the operate scope.
- `apps/server/src/ws.ts`: route the method to `AgentdBridge`.
- `apps/server/src/observability/RpcInstrumentation.ts`: count the method under `agentd`.
- `packages/provider-core/src/server/orchestrationInstructions.ts`: an accepted offer is not a started worker, and no follow-up is handed off on a task that hasn't ended.
- `apps/web/src/components/CommandPalette.tsx`, `apps/web/src/components/AddProjectToMachineDialog.tsx`, `apps/web/src/components/onboarding/WelcomePage.tsx`, `apps/web/src/hooks/useNewProject.ts`, `apps/web/src/hooks/useOpenLocalWorkspace.ts`, `apps/web/src/hooks/useThreadActions.ts`: ask for trust once after a project is added.
- `apps/mobile/src/features/projects/AddProjectScreen.tsx`, `apps/mobile/src/features/threads/turnThreadIntoProject.ts`: the same on mobile.
- `apps/mobile-nitro/src/features/projects/AddProjectScreens.tsx`, `apps/mobile-nitro/src/features/home/threadListActions.ts`: the same on the Nitro client.
- `apps/web/src/i18n/translations/*.json`, `apps/mobile/src/i18n/translations/*.json`: the new copy.

A task refused at start becomes a turn in its thread rather than a state of its own: unread marks and notifications already follow a turn on every client, and the agent learns that nothing has started. Next writes Claude Code's trust itself because Engine doesn't trust a checkout that an app registers.

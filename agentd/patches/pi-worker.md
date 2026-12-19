# Pi workers through LibraOS Engine

Expose Pi alongside the existing workers and explain Engine's enforcement limits without changing its policies.

## Files changed

- `packages/contracts/src/agentd.ts`: include Pi in worker contracts, describe enforcement capabilities and reject unsupported launch policy fields.
- `apps/server/src/agentd/AgentdBridge.ts`: validate launch requests before side effects and read Pi's Engine gateway model.
- `apps/server/src/agentd/AgentdBridge.test.ts`: prove Pi offer, dispatch and result reading with a stub Engine process, reject unsupported launch fields and cover queued starts and gateway configuration.
- `apps/server/src/agentd/AgentdConnectors.ts`: explain why native Pi and opencode connector editing is unavailable.
- `apps/server/src/agentd/AgentdConnectors.test.ts`: verify explicit connector limitations and mutation refusals for Pi and opencode. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/agentd/AgentdTeamNode.ts`: allow an installed Pi executable to accept team work.
- `apps/server/src/agentd/agentdJson.ts`: recognize Pi sessions and stale MCP registrations.
- `apps/server/src/agentd/skillCatalog.ts`: use Engine's common Skills directory for Pi. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/agentd/skillCatalog.test.ts`: include Pi in the cross-platform Skills directory cases.
- `apps/server/src/agentd/workerGatewaySetting.ts`: persist Pi's gateway choice while reading older settings.
- `apps/server/src/agentd/workerGatewaySetting.test.ts`: cover Pi gateway persistence and older records.
- `apps/web/src/components/agentd/AgentdBackgroundTaskRow.tsx`: display Pi's name on task cards.
- `apps/web/src/components/agentd/AgentdTeamNodeSwitch.tsx`: show the selected team worker's enforcement limits.
- `apps/web/src/components/agentd/StartQueuedTaskMenu.tsx`: expose Pi for queued tasks with its limits.
- `apps/web/src/components/agentd/StartTaskDialog.tsx`: show the selected local worker's enforcement limits.
- `apps/web/src/components/agentd/StartTaskDialog.browser.test.tsx`: verify worker switching, visible Pi limits and a supported launch payload.
- `apps/web/src/components/agentd/WorkerCapabilityNote.tsx`: render translated enforcement explanations from shared worker capabilities.
- `apps/web/src/components/agentd/WorkerGatewaySettings.tsx`: include Pi in worker gateway settings.
- `apps/web/src/components/agentd/WorkerPermissionMode.tsx`: explain Pi's permission limits and avoid promising universal command enforcement.
- `apps/web/src/components/agentd/WorkerReadiness.tsx`: describe missing Pi setup accurately.
- `apps/web/src/components/agentd/agentdVisibility.logic.ts`: use Engine's Pi check identifiers and keep interactive Pi MCP registration separate from managed worker readiness.
- `apps/web/src/components/agentd/agentdVisibility.logic.test.ts`: cover Pi readiness, independent managed MCP configuration and the connection repair action.
- `apps/web/src/components/agentd/startTask.logic.ts`: include Pi in shared worker choices and task drafting.
- `apps/web/src/components/agentd/startTask.logic.test.ts`: accept Pi in conversation task drafts.
- `apps/web/src/components/agentd/workerGateway.logic.ts`: recognize Pi's saved gateway without a nonexistent login check.
- `apps/web/src/components/agentd/workerGateway.logic.test.ts`: verify Pi gateway selection and preserve Engine URL checks for Claude and Codex.
- `apps/web/src/i18n/translations/de.json`: translate Pi readiness and worker enforcement explanations. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/en.json`: synchronize the source catalog for worker explanations and Pi readiness. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/es.json`: translate Pi readiness and worker enforcement explanations. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/fr.json`: translate Pi readiness and worker enforcement explanations. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ja.json`: translate Pi readiness and worker enforcement explanations. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ko.json`: translate Pi readiness and worker enforcement explanations. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pl.json`: translate Pi readiness and worker enforcement explanations. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pt-BR.json`: translate Pi readiness and worker enforcement explanations. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ru.json`: translate Pi readiness and worker enforcement explanations. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/sv.json`: translate Pi readiness and worker enforcement explanations. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/zh.json`: translate Pi readiness and worker enforcement explanations. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/workers.md`: document Pi launch entry points, policy and session limits, mobile scope and native connector support.

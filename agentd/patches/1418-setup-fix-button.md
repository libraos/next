# 1418: Fix button for setup checks `connect` fixes

The Background workers "Setup failed" notice offers **Fix** for a failing LibraOS Engine check that `agentd connect` writes right again (`claude-mcp`, `claude-hooks`, `claude-approval`, `codex-mcp`, `codex-approval`, `opencode-mcp`: agentd's `connectFixes`). Fix runs the bundled engine's `connect claude|codex|opencode` through the existing `agentd.connectAgent` RPC, whose settle re-reads the status; the notice shows Fixing… until a status read newer than connect's return answers, then "Fixed" or the remaining failure with connect's error. agentd's hand command moves under a "Fix by hand" disclosure, open after a failed fix. Other failures, and connections without the maintain scope, keep today's text and command.

Files (all ours unless marked):

- `apps/web/src/components/agentd/agentdVisibility.logic.ts`: `connectFixFor`, the check-to-tool map.
- `apps/web/src/components/agentd/agentdVisibility.logic.test.ts`: the map.
- `apps/web/src/components/agentd/WorkerReadiness.tsx`: `useConnectFix`, the Fix button, Fixed / still failing lines, Fix by hand.
- `apps/web/src/components/agentd/WorkerReadinessNotice.browser.test.tsx` (new): panel states against a fake engine.
- `apps/web/src/components/agentd/StartTaskDialog.browser.test.tsx`: its agentd mock gains `connectAgent`.
- `apps/web/src/lib/agentdState.ts`: `connectAgent` reports its failure in place, not as a toast.
- `apps/web/src/i18n/translations/*.json` (upstream): the new strings in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/workers.md` (ours): the Fix line.

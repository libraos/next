# Workspace terminal: clear the echoed line unless an error follows it (libraos/core#1853)

- `apps/server/src/terminal/Manager.ts`: `clear` takes an optional `unlessShownAfter` pattern and clears nothing when text shows after its last match in the history or in output not yet drained, decided under the terminal's lock. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/terminal/Manager.clear.test.ts`: cover that option, with queued text, queued controls only, and a clear and title cut across chunks.

The workspace terminal types `workspace ssh` behind a screen clear and drops the history before it, so the page never shows this computer's prompt or Engine path. An SSH or Engine error printed with or just after the clear must survive that drop; only the manager sees output it has not drained yet, so the decision is made there.

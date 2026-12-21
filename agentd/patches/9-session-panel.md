# #9 — Session panel

- `apps/web/src/components/chat/ThreadDetailsPanel.tsx` — Use upstream reorderable details blocks and workspace/Git rows, retaining Outputs, Background tasks and Engine workers as separate items. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ThreadDetailsCard.tsx` — Let the Outputs list scroll without displacing Environment controls at compact heights. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/threadDetailsItems.ts` — Default Context and Outputs to visible, preserve explicit preferences, and merge fork standalone sections with upstream ordering. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ThreadDetailsUsage.tsx` — Show context percentage and token count inline, with an explicit state for missing data. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ThreadDetailsOutputs.tsx` — List recent changed files from checkpoints and link to their turn diffs.
- `apps/web/src/components/chat/threadDetailsItems.test.ts` — Update the existing visibility test for the fresh-profile defaults and explicit Context override. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ThreadDetailsPanel.browser.test.tsx` — Update the existing panel checks for the headings and fallback, and cover file ordering and diff navigation. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Windows and Linux use the same web UI. Outputs passes each Git path through verbatim, preserving case and separators for the existing diff viewer. No filesystem paths are constructed and no processes are started by the panel. Verified in Chromium on Linux; native Windows was not available.

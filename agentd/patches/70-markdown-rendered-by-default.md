# Markdown files open rendered

- `apps/web/src/components/files/FilePreviewPanel.tsx`: rendered Markdown is on by default, so a `.md` link clicked in chat opens readable in the side panel (as Mermaid already does). The Source/Rendered toggle and a person's saved choice still apply; a link to a line still opens the source first to show that line. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

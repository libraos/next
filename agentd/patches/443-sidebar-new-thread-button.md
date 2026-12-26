# 443 — Visible New thread button on each sidebar project

- `apps/web/src/components/sidebar/SidebarProjectFolderHeader.tsx` — drop upstream's hover-only absolute wrapper, which needs upstream's `group/project-folder relative` row; the button sits in our row's flex line after the heading again, always visible, with the name truncating before it. The label stays upstream's "New thread in {project}", as in the chat header and command palette. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/Sidebar.browser.test.tsx` — check every folder's button is visible, inside its row, clickable where it is drawn and right of a truncated long name. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

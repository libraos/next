# 398 Choose where a new project is created

New project in the command palette showed only the default folder (`~/.t3/projects`). In the
desktop app it now has a **Folder** group: **Choose folder** opens the native folder picker and the
project is created in the chosen folder; **Use the default folder** returns to the default. The
summary line shows the path either way. `projects.createNew` takes an optional absolute
`parentDirectory`; the server keeps the default root when it is absent and refuses a relative one.

- `packages/contracts/src/project.ts` — optional `parentDirectory` on `ProjectCreateNewInput`.
- `apps/server/src/project/ManagedProjectFolders.ts` — `createNamedProject` claims its folder in `parentDirectory` when given.
- `apps/server/src/project/ManagedProjectFolders.test.ts` — a project created in a chosen folder; a relative folder is refused.
- `apps/web/src/components/CommandPalette.tsx` — the Folder group; folder picking and WSL path resolution moved into two helpers shared with Open in file manager.
- `apps/web/src/components/CommandPalette.composition.browser.test.tsx` — choose a folder, go back to the default, create in the chosen folder.
- `apps/web/src/hooks/useNewProject.ts` — sends the chosen folder.
- `apps/web/src/i18n/translations/*.json` — the new text in every language.
- `docs/user/source-control.md` — Choose folder for a new project.

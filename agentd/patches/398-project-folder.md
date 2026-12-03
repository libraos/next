# #398: Choose a folder for new projects

- `apps/server/src/project/ManagedProjectFolders.test.ts` — Prove chosen-folder creation and destination errors while preserving default-folder behavior.
- `apps/server/src/project/ManagedProjectFolders.ts` — Accept an existing destination folder and report missing, unwritable, invalid, or occupied targets.
- `apps/web/src/components/CommandPalette.composition.browser.test.tsx` — Exercise destination selection, cancellation, reset, and creation across web, remote, and desktop contexts.
- `apps/web/src/components/CommandPalette.tsx` — Reuse server folder browsing for new projects from both palette entry points on web and desktop.
- `apps/web/src/hooks/useNewProject.ts` — Send the chosen parent folder through the existing guarded create command.
- `apps/web/src/i18n/translations/de.json` — Translate the folder selection and default-folder actions.
- `apps/web/src/i18n/translations/en.json` — Generate the new folder selection and default-folder action strings.
- `apps/web/src/i18n/translations/es.json` — Translate the folder selection and default-folder actions.
- `apps/web/src/i18n/translations/fr.json` — Translate the folder selection and default-folder actions.
- `apps/web/src/i18n/translations/ja.json` — Translate the folder selection and default-folder actions.
- `apps/web/src/i18n/translations/ko.json` — Translate the folder selection and default-folder actions.
- `apps/web/src/i18n/translations/pl.json` — Translate the folder selection and default-folder actions.
- `apps/web/src/i18n/translations/pt-BR.json` — Translate the folder selection and default-folder actions.
- `apps/web/src/i18n/translations/ru.json` — Translate the folder selection and default-folder actions.
- `apps/web/src/i18n/translations/sv.json` — Translate the folder selection and default-folder actions.
- `apps/web/src/i18n/translations/zh.json` — Translate the folder selection and default-folder actions.
- `docs/user/source-control.md` — Describe choosing a server folder before creating a project in the current guide style.
- `packages/contracts/src/project.ts` — Add an optional parentDirectory to the shared new-project request.

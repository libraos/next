# Drives and New folder in the in-app folder list

The web app, and projects on another machine, have no system folder dialog. Their list ended at one disk's root and could not make a folder.

- `packages/contracts/src/filesystem.ts` — Add the drive list and create-folder types.
- `packages/contracts/src/rpc.ts` — Add `filesystem.listDrives` and `filesystem.createFolder`.
- `packages/contracts/src/server.ts` — Add `folderPicker`, so clients skip both on an older server.
- `packages/contracts/src/clientRpcPermissions.ts` — Creating a folder needs the file write permission.
- `packages/client-runtime/src/state/filesystem.ts` — Add the drive query and the create command.
- `apps/server/src/auth/RpcAuthorization.ts` — Listing drives needs the file read permission, as browsing does.
- `apps/server/src/observability/RpcInstrumentation.ts` — Group both methods with browsing.
- `apps/server/src/resourceTelemetry/HostResources.ts` — Export the mount path decoder for the drive list.
- `apps/server/src/ws.ts` — Route both methods to `agentd/hostFolders.ts` and advertise `folderPicker`.
- `apps/web/src/components/CommandPalette.logic.ts` — Add the drive rows and the New folder row.
- `apps/web/src/components/CommandPalette.tsx` — Load drives, name a new folder in the path, create it and go into it.
- `apps/web/src/components/CommandPalette.composition.browser.test.tsx` — Cover both for a project on another machine.
- `apps/web/src/i18n/translations/*.json` — Translate the new text.
- `docs/user/source-control.md` — Say where drives and New folder are.

# The SSH launch helper starts faster

Every probe of an SSH launch starts a process that loads `sshHelper.ts`. Run from source, as the launcher tests do, each start took about 0.9 s, much of it transpiling all of `@t3tools/contracts` for one constant. On a busy CI runner the shared-home launcher tests then passed their 30 s limit and failed the full suite a release needs.

## Upstream files changed

- `packages/contracts/package.json` — a `./desktopBootstrap` export, so the constant's file can be imported alone.
- `apps/server/src/desktopUpdate/DesktopUpdateMarker.ts` — imports the update marker's lifetime from that export.
- `packages/ssh/src/tunnel.test.ts` — the two shared-home tests wait one poll for the local server, not three; one already proves the launch waits instead of starting a second server.

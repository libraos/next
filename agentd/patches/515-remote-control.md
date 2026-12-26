# `/remote-control` and `lnext remote-control`

- `apps/server/src/binCli.ts`: add the `remote-control` subcommand beside `relay`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/feedback/FeedbackReport.ts`: a report may name `lnext remote-control` as its subject. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/gateway/deviceSignIn.ts`: export the secret name of the signed-in account, so the CLI reads the account the desktop sign-in stored.
- `apps/server/src/gateway/LibraosGateway.ts`: import that name instead of declaring it.
- `apps/web/src/composer-logic.ts`: `remote-control` is a built-in slash command. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/useComposerMenuItems.ts`: offer `/remote-control`, and hide a provider's own command of that name in its place. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/composerSlashCommandSearch.ts`: `/remote-control` works only at the message start. This file matches upstream in [the December 20 sync](sync-2026-12-20.md).
- `apps/web/src/components/chat/ChatComposer.tsx`: selecting it types `/remote-control ` so `off` or `status` can follow. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/useComposerSend.ts`: sending it opens the remote-control card instead of a turn. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/ChatView.tsx`: hold the card and offer the command on server threads. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json`: the card's and menu's copy. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

The card (`apps/web/src/components/agentd/remoteControl/`) and the CLI (`apps/server/src/agentd/relay/remoteControl*.ts`) use the calls Settings → Phone uses: the relay status, its on/off switch, the LibraOS sign-in and "Turn on remote access". A relay connected by hand with `lnext relay connect` is shown and never replaced (#515). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

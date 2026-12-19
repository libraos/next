# Opening a workspace fills itself in

- `apps/web/src/i18n/translations/*.json`: the create form's, the after-open notes' and the credentials rows' copy. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Opening a workspace asks for a name and a spending limit only. After Engine's open succeeds, Next's server sets this computer's git name and email inside while Engine's `to_set` still lists the git identity, so one LibraOS Console gave is left alone; the form says so in one line. When this computer is signed in to GitHub, the form offers one unticked confirm to bring that sign-in in; the token is read on the server and piped to `workspace set NAME github-token` only after the open succeeded, only with the tick, and only while Engine still lists GitHub. A failure of either shows on the workspace's card and never fails the open. The card then lists what `to_set` still names, with Engine's own commands.

The credentials rows show where each ready item comes from (Engine's check `source`: LibraOS Console, set by you, the gateway's workspace key, your own key, a sign-in inside). GitHub is marked optional, and a ready model or git identity keeps its form folded behind Use my own key or Change.

Engine clones `--repo` only when GitHub is already signed in inside, and doesn't go back to it on a later open or wake (core#1832). So Next's server runs the clone and `workspace setup --repo` itself once it brought GitHub in, and the page asks for the same `checkout` action after GitHub is set or copied under Credentials. A failure never fails the open; the card shows the reason, Try again and the command. This path doesn't run the repository's `[environment]` setup command, which Engine's own open does.

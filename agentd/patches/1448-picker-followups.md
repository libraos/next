# 1448 Repository picker follow-ups

Review follow-ups to #1440 (next#394). The Cloud Workers task form keeps a repository the person
chose when the list later changes or can't be read, and sends it; Start waits while the list
reports GitHub not connected, revoked or without the App. A Replace question and a GitHub refusal
apply only to the repository they were about. The checkout's suggested check isn't used for
another repository. A checkout without a GitHub origin can run in the cloud on a chosen
repository, and `OWNER/REPO` can always be typed: in the picker's search, or in a text field when
Engine can't list repositories. The Next server refuses a Replace for a project with no
unconfirmed submission, and treats `repos_unsupported` like an Engine without `cloud repos`.

Release review of next#411: a Next server from before the list drops `cloud.project`, so a client
connected to one offers only the checkout's origin and asks for a server update. The free-text
field uses what was typed only on Enter, leaving it or **Use**, so a valid prefix never becomes the
destination. A delayed Replace whose reservation already names a task returns that task even when
Engine's search fails.

Release review of next#412: a repository still being typed in the field stays in view and holds
Start when the list comes back, until Enter, leaving it or **Use** commits it.

- `apps/web/src/i18n/translations/*.json` — the picker's new text in every language. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/client-runtime/src/state/agentd.ts` — a server without the list RPC reads as outdated.
- `docs/user/workers.md` — typing a repository, checkouts without a GitHub origin, the check.

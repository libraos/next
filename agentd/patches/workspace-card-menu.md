# Workspace card: daily actions on the card, the rest behind its name

- `apps/web/src/i18n/translations/*.json`: the details' copy. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

A running workspace's card showed six buttons of equal weight. It now keeps Terminal and Ports on the card (Wake on a saved one). Pressing the workspace's name opens its details: Open dash, Credentials, Save and, last, Remove, each with a line saying what it does. Remove still asks before it deletes.

Save is a detail because the gateway already saves a machine left idle.

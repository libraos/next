# Workspace UI fixes from the end-to-end test (libraos/core#1834)

- `packages/contracts/src/rpc.ts`: declare `agentd.workspaceTask`, one workspace task's details.
- `apps/server/src/ws.ts`: route the method to the agentd bridge, and tell `AgentdWorkspaceSessions` whether the session is this computer's desktop app (`desktop-bootstrap`), the only client given the dash's one-time link.
- `apps/server/src/auth/RpcAuthorization.ts`: `agentd.workspaceTask` is a read, like `agentd.workspaceTasks`.
- `apps/server/src/observability/RpcInstrumentation.ts`: count the method under `agentd`.
- `apps/web/src/i18n/translations/*.json`: the copy below.

Only checks of this machine's Engine itself (binary, config, ledger) stop a task bound for a workspace or Cloud Workers; its worker tools, sign-ins and limits are for local workers. A blocked Start names what it waits for beside the button. With Run on set to a workspace, the dialog leaves out this machine's model prices, local worker count and sign-in hints, and Run on shows Cloud Workers disabled, with the reason, until they are set up here.

New workspace takes a repository, filled from the current project's GitHub origin, and opens with `workspace open NAME --repo OWNER/REPO`, with or without `workspace defaults`. Engine clones it only with a GitHub sign-in inside and says nothing of the skip in `--json` beyond the `github` item of `to_set`, so after an open (or wake) whose `to_set` names it the page says the repository isn't checked out, and how to finish: set GitHub, then run in Terminal a line that clones it if it isn't there and runs `workspace setup --repo` on it, which registers it and makes Claude Code trust it (`repo add` alone left Start refused). Adding it to `[sync] repos`, which PR delivery needs, is in `workspace setup` only with core#1836, which also clones it once the token is set. The GitHub row of a workspace's credentials takes a pasted token (`workspace set NAME github-token`, on stdin) and asks for a sign-in only while GitHub isn't ready.

The workspace terminal is handed to the page only after the typed `workspace ssh` line has cleared the screen and the history before it is dropped, so this computer's prompt and Engine path never show. A workspace opened elsewhere shows one sentence, not Engine's problem text as well. The list is read every 10 seconds, and the page's Refresh reads it too.

A task row under "In workspace NAME" opens to its state, check result, branch and cost from `workspace task NAME ID --json`, read again every 5 seconds while it is open and unfinished; Engine goes inside only when its record is due and never wakes a saved workspace. Background tasks prints no "No background tasks" beneath a workspace's tasks.

Open dash shows on every running workspace this computer holds the key of. The dash listens on the loopback address of the computer running the server. The server gives its one-time sign-in link only to a session of this computer's desktop app, which opens it in the system browser as before. Every other client (the web, a page on an SSH forward of a loopback address included, or another computer's environment in the desktop app) gets only the dash's address: the card says it runs on the server's computer, gives the address and never says it opened. The server can't tell a forwarded loopback page from a local one, so the web is always told the address.

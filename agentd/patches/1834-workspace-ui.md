# Workspace UI fixes from the end-to-end test (libraos/core#1834)

- `apps/web/src/i18n/translations/*.json`: the copy below.

Only checks of this machine's Engine itself (binary, config, ledger) stop a task bound for a workspace or Cloud Workers; its worker tools, sign-ins and limits are for local workers. A blocked Start names what it waits for beside the button. With Run on set to a workspace, the dialog leaves out this machine's model prices, local worker count and sign-in hints, and Run on shows Cloud Workers disabled, with the reason, until they are set up here.

New workspace takes a repository, filled from the current project's GitHub origin, and opens with `workspace open NAME --repo OWNER/REPO`, with or without `workspace defaults`. The GitHub row of a workspace's credentials takes a pasted token (`workspace set NAME github-token`, on stdin) and asks for a sign-in only while GitHub isn't ready.

The workspace terminal is handed to the page only after the typed `workspace ssh` line has cleared the screen and the history before it is dropped, so this computer's prompt and Engine path never show. A workspace opened elsewhere shows one sentence, not Engine's problem text as well. The list is read every 10 seconds, and the page's Refresh reads it too.

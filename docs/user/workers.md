# Hand a task to a worker

With [LibraOS Engine](https://github.com/libraos/engine) set up, you can hand a task from a
conversation to a background worker (Claude Code, Codex, opencode or Pi). LibraOS Engine runs the worker
on its own branch and checks the result; the task shows in **Background tasks**.

## Start a task

Open **Hand to a worker** from the slash menu (type `/` in the composer), from the
command palette, or from the suggestion above the composer when a turn runs long. Fill in the
goal, acceptance criteria, check command and budget, then choose **Start**.

The **Background workers** line at the bottom of the sidebar says whether a worker can start
from the open project: **Ready**, **Setup required** or **Setup failed**. Ready needs LibraOS
Engine set up with no failing check the worker needs, the default worker signed in, and a Git
repository; a failing check of another worker's link does not stop it. Click the line for the
reason and its fix. When the failing check is LibraOS Engine's link to Claude Code, Codex or
opencode (its MCP registration, hooks or approval settings), **Fix** writes that link into the
tool's settings again and checks once more; the command it stands for is under **Fix by hand**.
Pi workers get their link from Engine for each run, so a failing **pi-mcp** check stops no worker;
it is your interactive Pi's link, which you fix with `libraos-engine connect pi`. After fixing
something in a terminal, choose **Refresh** there to check again. For a worker on your machine,
**Hand to a worker** makes the same check and starts nothing until it passes. A task for Cloud
Workers or a workspace runs that place's own worker, so only LibraOS Engine's own checks hold it
back: this machine's worker sign-in and its link to the tool don't, and a workspace task doesn't
need the open folder to be a Git repository. Missing LibraOS Engine Skills only show a warning.
In a cloud workspace the line reads **Optional** when only a Git name and email are missing: chats
work without them, and workers there need them before they start.
If the field you chose on the [Welcome page](./welcome-page.md) isn't **Engineer or developer**, the
line also reads **Optional** while LibraOS Engine isn't set up on your computer, or while all that is
missing there is what only workers need: Claude Code, Codex, Git, a name and email for Git, or the
service that starts workers. Chats work without them. Any
other check that stops workers still reads **Setup failed**.

For a worker on your machine, the working directory must be a Git repository on a named branch.
From `main` or `master`, the worker runs on a new branch in its own worktree and leaves your
checkout alone.

For LibraOS Cloud Workers, link your LibraOS account in **Settings → Workers → Cloud Workers**. Cloud
Workers and [cloud workspaces](./workspaces.md) run on LibraOS, so they go on while this computer is off; signed
out, each says it needs a LibraOS account and offers **Sign in to LibraOS**. Choose
**Connect GitHub** and check that the code on the approval page matches the one in Next.
Use a GitHub account with write access to the repositories where you want to run tasks.

Choose **Install the GitHub App** and select the repositories you want Cloud Workers to use.
An organization owner or repository admin can install the App. Anyone else can request it
from the same page. In **Hand to a worker**, set **Run on** to **Cloud Workers** to check both
steps for the current repository (with an older LibraOS Engine, turn on **Run in the cloud**).
With an older LibraOS Engine, use **Install the GitHub App** to set up repository access.

With **Run on** set to **Cloud Workers**, **Repository** lists the repositories your GitHub account can push
to and that have the App. It starts on the current checkout's repository; search it to run the
task on another one. If yours is missing, choose **Install or configure the LibraOS GitHub App**
to change which repositories the App can use, then come back to Next and the list updates. A
repository the list leaves out can still be typed as `OWNER/REPO`; Cloud Workers check its access
when the task starts. A checkout whose origin isn't on GitHub can run in the cloud too, once you
choose the repository.
A cloud task on another repository can't be opened with **Review changes** in this checkout; open
its branch on GitHub instead. A check command suggested for this checkout isn't used for another
repository; enter one for it if you want the result verified.
With an older LibraOS Engine, **Repository** is a text field that starts on the current checkout's
repository; press Enter or choose **Use** after typing another. Connected to a Next server from
before the repository list, a cloud task runs only on the checkout's repository until that server
is updated.

**Model access** starts on the model your session uses: a model on the LibraOS Gateway runs the
cloud task on LibraOS, and a model on your own API key starts on **Your API key**. A Claude or
ChatGPT subscription sign-in stays on your computer, so a session on one starts the cloud task on
LibraOS, or on your API key when you aren't signed in to LibraOS, and says why. You can still
choose another option before **Start**.

A session on a custom gateway from **Settings → Providers** starts on **Your gateway**: the cloud
worker sends its model requests to that gateway with the key saved for it, which this computer
hands to the task and LibraOS doesn't store. LibraOS bills the worker's time and your gateway bills
the models. A cloud worker reaches only a public https address on port 443, with no user name,
password or query in the URL, so a gateway on your own network or another port runs its tasks on
your computer instead. This needs LibraOS Engine v0.1.36 or later. The task then names the
gateway's address (never its key) where it says what pays for its models.

## Code changes you ask for in chat

With **Settings → Workers → Run tasks on** set to **Cloud Workers first**, a request in a Code
session whose outcome is a change to the repository (tiny edits included) is handed to a worker
instead of being made in your checkout. The agent doesn't ask first: it says where the task runs
and its cap, using **Settings → Workers → Default budget**, and the session shows the task's card.
Questions, reviews, planning and work that needs your machine stay in the chat; say "do it here"
to keep any request local. With **This machine**, the agent edits your checkout as before, unless you
ask for workers or for several pieces of work at once (see below).

The card shows where the task runs and why, its cap and **Cancel**; then its state, time and cost;
and at the end its result, **Open PR**, **Pull to local** and **Continue**. **Pull to local** brings
the task's branch into your checkout only when you choose it, asks first if you have uncommitted
changes, and stops rather than replace a file Git ignores, such as a local config. For a task that
ran on code uploaded from your machine, it adds the task's own changes to your files instead, as
uncommitted changes beside yours, and leaves your branch where it is; if they conflict with yours,
nothing is applied and the card names the files. **Check out the branch** switches to the task's
branch instead, once you have committed or stashed your changes. **Continue**
starts your next request in the composer, so the follow-up task builds on the same branch. When the
task ends, the session continues by itself and the agent reports the result. If the task ran on your
machine instead of the cloud, the card says why and offers the fix, such as **Buy credits**. A task
for a repository Cloud Workers can't reach on GitHub simply runs on your machine; connect GitHub in
**Settings → Workers**. A task on your machine shows **Starting…** for up to two minutes while its
worker starts. If it can't start, the session tells you, with a notification if those are on.

Claude Code works only in folders you trust. When you add a project and Claude Code starts your
workers, the app asks once. If a task still meets an untrusted folder, its card shows **Needs
attention** and the chat that handed it off waits for you: **Trust and start** trusts the repository
itself, even when a folder above it is already trusted, and starts that task. Other tasks waiting for
the same folder may start by themselves afterwards; if one still waits, start it from its own card. A
task that builds on an unfinished one keeps waiting. For any other start problem, the card says
what it needs, and **Retry** tries again where that can help. The task's row in **Background tasks**
says and offers the same, and **Details** on the chat's **Waiting on you** line takes you to the card
or that row.

The chat also waits for you while a task it handed off waits for an approval, an answer for its worker
or a higher budget, and says which. It stops waiting once the task goes on or ends. A Cloud Worker
that reaches its budget ends its task instead, so the chat continues with the result as for any other
finished task.

When two sessions work in the same folder at once, a handed-off task can miss its
card; it still shows with your background tasks. If LibraOS Engine refuses a hand-off, the session
gives its reason once the turn ends. If the hand-off's answer is lost, for example when the agent's
turn times out, the session says the outcome isn't known yet, names any task LibraOS Engine has made
from the folder since, and shows the task's card if the answer still arrives. A task missing from your
background tasks doesn't mean the hand-off failed, so don't ask again until you know, or the work can
run twice. On a team, your team admin raises the allowance and
sets **Run tasks on**. If the app says your sign-in can't change **Run tasks on**, sign out of
LibraOS and sign in again, or change it in Console under **Workers**. If it says your LibraOS key
can't read usage, the key lacks the budget scope: tasks stay on this machine until you sign in again
or connect a key that has it, unless you choose the cloud for a task yourself.

While a cloud task runs, its card shows what the worker is doing, such as "Running check · go test
./...", and updates every few seconds while the card is on screen. **Show progress** lists the
latest steps as they arrive. When a task ends with changes, the card counts them, such as
"+42 -18 · 5 files"; choose that to read the diff without pulling the branch. If GitHub doesn't have
the branch, as for a task that ran on code uploaded from your machine, the diff comes from the
task's own branch in your checkout (`agentd/` and the task's id) once LibraOS Engine has brought it
in. For uploaded code it shows only the task's own changes, not the uncommitted changes that went up
with it; otherwise it is compared with the commit you have checked out. Over a remote connection,
that needs `filesystem:read`. With an older LibraOS Engine, the card shows neither.

When a turn ends with work the agent says it could not finish, the reply offers **Run locally**,
**Run in cloud** (once Cloud Workers are set up) and **Keep in chat**. The first two open **Hand to
a worker** with that work as the goal; nothing starts until you choose **Start**.

**Settings → Workers → Local workers at once** sets how many workers run on your machine at the
same time. It suggests a number from the machine's cores and memory (half the performance cores, or a
third of all cores where they are not told apart, at most one per 16 GB of memory, and never fewer
than 4), used only if you choose it.

In **Background tasks**, a queued local task with no agent chosen waits until someone
starts it. Use **Start with…** to choose an agent for the working directory shown in the
menu, or **Stop** to cancel the task. Tasks addressed to a recipient or waiting for a remote
worker show who can pick them up. If LibraOS Engine pauses automatic retries, look under **Waiting**
for the reason. Use **Start anyway** to retry an eligible task in its listed checkout. A task
whose worker asks for your approval also waits there: open its card to read the request, add a
note if you like, and choose **Approve** or **Reject**. The same buttons are under **Needs you**
on the LibraOS Engine page, and the session panel marks such a worker **Needs approval**. LibraOS Engine
still decides who may answer: on a team, a request from your own task goes to someone else, and
LibraOS Engine's reason shows beside the buttons.

## Pi workers

Choose **Pi** under **Worker**, or in a queued task’s **Start with…** menu. The command palette
and slash menu open the same worker dialog on web and desktop. Native mobile can follow and
stop local Engine tasks, but does not yet start workers of any kind.

Pi runs as a managed Engine worker, with task checks, budgets and usage reporting. It has no
sandbox, network restrictions, command rules or permission prompts. Engine refuses a Pi run
when a role requires a sandbox or network policy, or your rules require asking or blocking a
specific command. Blocks on whole tools are supported. Publishing restrictions are instructions
in Pi’s prompt, so Pi cannot enforce them as command rules. Choose another worker if you need
those protections; the app does not lower your Engine policies to start Pi.

An answered question starts a new Pi session with the answer. Pi workers do not resume a previous
session. **Retry** retries starting an offered task; it does not resume a Pi session.

Set worker policies in Engine configuration. The task form does not override them.

The native connector editor supports Claude Code and Codex. Manage opencode’s connectors in
opencode’s own configuration. Pi connectors use the **pi-mcp** extension, which the editor does
not configure. Engine supplies each Pi worker’s MCP configuration for that run, independently
of your interactive Pi registration. Use `libraos-engine connect pi` to connect interactive Pi to
Engine.

## Ask for several tasks at once

Ask in your own words, for example "add tags, search and export, plan it, then run all three in
parallel". You don't need to name LibraOS Engine or workers. Nothing starts yet: the agent reads the
code and answers with a short plan, one task per piece, each with its goal, what counts as done, its
check and its budget (**Settings → Workers → Default budget**). The plan says which tasks wait because
they edit the same file. The agent writes the plan, so read it before you agree.

Reply "go" to start the tasks, or say what to change and get a new plan. With **Run tasks on** set to
**This machine**, they start as one LibraOS Engine plan:

- Each task runs as its own worker on your machine and gets its own card with its own cost. A plan's
  card shows the total. How many run at once depends on LibraOS Engine's worker limit, and tasks whose
  files overlap run one after another.
- When all have ended, the agent answers with one table: task, branch, check and estimated cost. If a
  task ends without finishing or its check fails, it tells you then, before the others end.
- The branches are separate; bring in each one from its card.

With **Cloud Workers first**, the agreed tasks are handed off one by one instead: there is no plan card
or plan total, and the chat continues as each one ends.

With **This machine**, an ordinary single request stays in the chat. Say "do it here" to keep parallel
work in the chat too. Without LibraOS Engine, the agent says so and does the work in the chat.

## Get a task card from the conversation

In **Hand to a worker**, choose **Draft from this conversation**. The session's agent
is asked to write the task, and its reply shows in the chat as a task card with **Start** and
**Edit**. **Edit** opens the dialog with the card's fields.

Only that button produces this draft card. If you ask in your own words, for example
"hand this to a worker", the agent shows a plan in its reply and creates the task itself once you
agree; the task's card then appears in the session.

## Budgets

A budget is minutes (`60m`), dollars (`$5`) or both (`60m,$5`). The worker is stopped
when it runs out.

A dollar limit for a worker on your machine needs model prices in LibraOS Engine's
`[budget.prices]`. Without them the default budget is minutes only, and a budget with dollars is
flagged before **Start**. Cloud Workers are priced by the service and always take a dollar cap.

The default comes from LibraOS Engine's estimate for similar tasks, else from **Settings →
Workers → Default budget**.

Before you start a cloud task, the summary says the dollar amount it stops at when that is known
and, once LibraOS has enough recent cloud jobs on the same agent to tell, what such jobs usually
cost. An automatic task on a plan stops at your budget or less, as the plan's allowance allows. **View cost**
on a cloud task in **Background tasks** opens that job's costs in the LibraOS Console.

## Worker providers

A task can ask for its worker's model requests to go through a gateway. When none is bound for
that worker on this computer, **Start** says so and offers **Bind provider**. An owner of LibraOS
Engine chooses there, or in **Settings → Workers → Worker providers**:

- **Always use this provider.** LibraOS Engine tests the endpoint with the key first, then every
  task uses it without asking.
- **Ask again if the endpoint changes.** Nothing changes; a request for any other endpoint waits
  for an owner here.
- **Revoke access.** Workers go back to the tool's own sign-in.

A binding applies to every project on this computer. Once it is set, **Start again** runs the same
task; nothing has to be typed again. The key is passed to LibraOS Engine once and is not kept,
shown or logged by the app; endpoints are shown by their address only.

## What workers may do without asking

When you set up LibraOS Engine, you choose how much its workers may do without asking:

- **Ask first.** A worker stops and waits when a command needs permission. The task then says
  it is waiting and shows the command to answer it in a terminal, such as `claude attach`.
- **Run without asking.** Workers run in their own worktree, with network. They must not push,
  merge or open a pull request; enforcement depends on the worker. Budgets and checks still apply.

**Settings → Workers** shows the current choice. You can switch to **Ask first** there at any
time. Going back to **Run without asking** is done in a terminal, with the command Settings
shows.

# Welcome page

LibraOS Next shows a Welcome page, **Welcome to LibraOS Next**, when you open a
new installation. Existing workspaces skip it. You can check your agents, sign in
to LibraOS, connect a key or gateway, and import projects you have used before.
You do not need an account to open the page. Invited to a LibraOS team? Accept
the email invite in your browser, then sign in to LibraOS with that email.

To see the page again, go to **Settings → About → Welcome page** and select
**Open**. Direct links, such as Settings, open normally before setup is done.

If LibraOS Next cannot confirm the workspace during startup, it shows
**Still connecting** instead of opening the app. Select **Reload** to try again.

If LibraOS Next cannot read your saved settings, it shows **Could not read settings**.
Select **Retry** after storage becomes available. Setup does not replace
unreadable settings with defaults.

## Your field

The page first asks **What is your field?**: Legal, Finance and accounting,
Sales and marketing, Operations, Engineer or developer, or Other. Your field
only picks what setup recommends; it never limits what you can use later.

- **Engineer or developer** shows the agents and projects described below.
- Every other field, **Other** and **Skip** keep setup to two steps with nothing
  to install: sign in to LibraOS, which gives you models through the LibraOS
  Gateway, then **Continue to Connectors** to add the apps you use, such as a
  case or document system, and sign in to them in your browser. Coding agents,
  projects and terminals are not shown, and the sidebar lists background workers
  as optional instead of asking you to set them up.

Your field is kept on this device. To change it, pick another under **Your
field** in **Settings → About**, or open the Welcome page again from there and
choose **Change your field**. Setting up an agent
from a chat, or importing projects from **Settings → Projects**, always opens
the agents and projects setup.

## Agents

The first row is **LibraOS**: one account for cloud workers that keep going
while this computer is off, all your computers and your phone, and models with
no agent to install. You do not need it for your own agents, which keep their
own sign-in and billing. **Sign in** opens LibraOS in your browser; sign in or
create an account there and click **Approve**. Until you do, the page shows only
the code to check, **Open LibraOS again** and **Cancel**; a code that expired
offers **Get a new code**. Once you are connected, the row names the Gateway's
agents that are ready and your balance, and **Manage** opens the LibraOS Gateway
screen. When the credits are used up, the row says so and offers **Buy credits**.
If the Gateway rejects this computer's key, only the Gateway's models are
unavailable: the row says so and offers **Reconnect**, and the rest of the
account still works.

Below it, the Welcome page checks Claude Code, Codex, and opencode on the selected
computer. Open **More agents** to see other agents or browse the ACP Registry. You
do not need to set up all three; **Continue** is available once any agent is
ready, including the Pi that LibraOS adds when you sign in. Checked projects are
imported when you continue.

- **Turn on** enables an agent that is off on this computer, including one only
  some projects use. LibraOS Next then checks whether it is installed and signed in.
- For Claude Code, Codex, and opencode, **Install** or **Sign in** opens a setup
  terminal. Review the command and press Enter to run it. Installing opencode
  from this page requires npm on the computer running the agent.
- When LibraOS Next knows an installed version does not work with it, **Update** opens
  the agent in **Settings → Providers**, which shows the version to use and updates it
  when it can.
- Other agents, and agents that could not load, open their page in
  **Settings → Providers**.

The setup terminal uses the home directory and environment configured for the
provider instance. Sensitive values remain redacted in Settings and
terminal metadata while the terminal process can use them.

If no agent is ready, **Skip for now** finishes setup without one; connect an
agent later in **Settings → Providers**.

## Setup steps

Below the agents, **Setup steps** shows what is done and what is left. Only
an agent is required; the other steps are optional and each says what it adds:

- **Choose a default agent** opens **Settings → General** at **Model**, the
  agent and model new threads start with. Until you choose, the app picks one
  that is ready.
- **Sign in to LibraOS** opens the LibraOS Gateway screen. It stays open while
  the Gateway rejects this computer's key, so you can sign in again.
- **Connect tools** and **Choose skills** open **Customize** on Connectors or
  Skills. **Connect tools** is done once a connector you or your project added
  is switched on, for every agent or in an agent's own settings (a gateway's
  tools do not count), and **Choose skills** once an agent has a skill you or
  your project added (the skills an agent ships with do not count). For an agent
  that cannot list its connectors or skills, select **Mark done** when you have
  what you need; **Undo** takes it back.
- **Allow notifications** asks your system for permission and turns on
  **Thread notifications**. If your browser or system blocks notifications
  later, the step shows as not done again.

**Skip** sets an optional step aside, and **Undo** brings it back. The steps are
kept for each computer, so open the Welcome page again from **Settings → About**
to finish them later.

## API keys and gateways

<<<<<<< HEAD
**Use an API key or custom gateway**, below the agents, lets you choose **LibraOS Gateway** and the agent to
use it with, then **Sign in with LibraOS**: your browser opens to sign in or
create a LibraOS account and approve a code, and LibraOS makes a key for this
environment. **Use an API key instead** takes a **LibraOS API key** you paste.
The key stays on that environment; **Disconnect** removes it. Codex on the Gateway lists every
model the key allows, and Claude Code all but a few named below, other families
too. In the model picker each other family is a closed section under the agent
(**OpenAI · LibraOS Gateway**, **Google · LibraOS Gateway**), and so are the agent's own models by full id; click one to open it. An agent's own models show twice,
by catalog name and by full Gateway id (`openai/gpt-5.5`), with the same options,
except that a full Claude id has no 1M context choice; both run that model,
unless the key also lists the bare id (`gpt-5.5`) as a route of its own: the
catalog-named row then runs that route. Claude Code leaves out the few ids
it would run as another model, such as `best`, `default` or a name ending in
`[1m]`; Codex still lists them.
=======
- Git repositories active in the last 30 days with at least three conversations are pre-selected (excluding already-added projects). Use **Review all** to customize the selection.
- Your home directory, the system temporary directory, and `Downloads` are never offered on their own. Add one as a project first, for example `t3 project add ~`, and it appears in **Review all** with its conversations.
- Codex chats kept in its scratch folder count toward their Codex project.
- Conversations active in the last 30 days are imported so you can continue them in T3 Code.
>>>>>>> upstream/main

The **LibraOS** card at the top of **Settings → Account** shows which account
is signed in, or that a pasted API key is connected.

The account entry at the bottom left of the sidebar shows the same LibraOS
account and has **Sign out**. Its **Agent accounts** list shows whether each
coding agent you sign in to yourself, such as Claude Code or Codex, is signed
in, signed out, or uses an API key or endpoint you configured for it, even when
LibraOS cannot be reached. To sign an agent in or out, or change its account,
choose **Manage agent accounts in Settings**. In a phone-sized window, use
**Settings → Providers** directly.

Connecting adds agents named **Claude Code · LibraOS**, **Codex · LibraOS**,
**opencode · LibraOS** and **Pi · LibraOS**. Pi needs nothing else installed:
LibraOS Next ships Pi and uses it when no `pi` is on your `PATH` (your own
install wins). This Pi keeps its own settings, so your `~/.pi` stays as it is.
If no default model is chosen yet and neither Claude Code, Codex nor opencode
is installed, it becomes the default.

Signing in to LibraOS also adds **Antigravity · LibraOS**, which runs Gemini
models through LibraOS with your LibraOS key. It needs Antigravity installed
(see [Antigravity](providers-antigravity.md)) and lists Antigravity's own
models. Your own Antigravity, its Google sign-in and `~/.gemini` are not
changed.

On the **Enterprise** plan, LibraOS runs Claude models only in Claude Code and
GPT models only in Codex. So **Claude Code · LibraOS** lists Claude models but no
GPT ones, **Codex · LibraOS** the other way round, and **opencode · LibraOS** and
**Pi · LibraOS** list neither; other models stay in every agent. A chat started
in another agent before the plan changed says that its model no longer runs there
and doesn't send. Your message stays in the box: choose another model, or
**Continue in Cloud** where the chat offers it.

When your Enterprise team's models run on your company gateway instead of
LibraOS, Settings and Usage show that line, with the gateway's address, in place
of plan use and credits. Use the gateway's models (add it in Providers as a
Custom endpoint); a LibraOS agent's turn, or a task sent to Cloud Workers, stops
at once with the same message.

When LibraOS counts your company gateway's use against your Enterprise plan,
Settings and Usage show the plan as they do for a Team instead: the 5-hour,
weekly and monthly use with their resets, or your own limit if your team's owner
set one. The model picker marks your workspace's models with **Plan**. At a limit,
the chat stops and says which limit was reached, when it resets and who can raise
it; choose **Resume at reset** to go on by itself.

The desktop app also ships Codex, so **Codex · LibraOS** needs no install. The
first time you connect a gateway, LibraOS Next sets it up, which takes up to a
minute and no download; your own `codex` is used instead when one is on your
`PATH`. When it is ready, Codex becomes the default in place of Pi, unless you
have picked a model yourself.

Your own Claude Code stays apart from **Claude Code · LibraOS**, and the model
picker names what it signs in with: a subscription in the model's badge, such
as **Claude Pro**, anything else beside the agent's name. A LibraOS Gateway
address and key in the environment LibraOS Next starts from are left out, so
your Claude login is used. If it reads **Claude Code · Claude API
Key**, a key of your own (`ANTHROPIC_API_KEY`) wins over your Claude login:
remove it from your shell profile to use your subscription. **Claude Code ·
LibraOS Gateway** means Claude Code's own settings or the agent's variables
send it to the Gateway.

Each model row also says who pays for a turn:

- **Claude Max**, **ChatGPT** and the like: the quota of your own
  subscription, by its name, or **Subscription** when the sign-in does not
  name it.
- **Plan**: the LibraOS Gateway while your account has a LibraOS plan.
  Turns use the plan's allowance first, then your credits if **Use credits
  after the plan limit** is on.
- **Metered**: charged per token, from your LibraOS credits on the Gateway
  without a plan, or to an API key.
- **Gateway**: the Gateway with a key that was not made by signing in
  here: a key you pasted, or one an agent or a gateway you added sends. The
  LibraOS account that owns the key pays, by its plan or its credits, and it
  may not be the account you are signed in to.

Point at a badge to see which account it bills; the picker's footer names it
for the model you picked. Point at **Standard**, **Fast** or **Ultracode** there
to see what each costs: Fast is the same model with faster output, so it uses
your quota or plan allowance faster, or costs more per token. Ultracode lets the
agent split the task across parallel subagents, which uses many times the
tokens.

### LibraOS credits

Gateway use is paid from your LibraOS credits. While the Gateway is connected, its
panel, the **LibraOS** card at the top of **Settings → Account** and the
**Usage** page show the balance. To get there from anywhere,
search Settings for "credits" or run **Buy LibraOS credits** from the command
palette.

Choosing an amount under **Buy credits** opens Stripe Checkout in your browser.
You pay there; the app never sees your card. The balance refreshes when you come
back to the app, and a payment can take a few seconds to show. **Manage billing**
opens the Credits page of the LibraOS Console, which is also where you buy if
the app cannot start a checkout.

When the credits run out, a Gateway agent's turn stops with **Your LibraOS
credits have run out.** Buy credits, then press **Retry** to continue where the
agent stopped. Pi cannot resume a turn, so with Pi send a message instead.
Starting a cloud worker without enough credit offers **Buy credits** too.

A Claude turn that stops for billing says which account ran out. Only **Your
LibraOS credits have run out** is your LibraOS balance. If it says the LibraOS
Gateway's model provider refused the request, your balance and your Claude plan
are fine and signing in again will not help: try again later, or pick
**Claude Code** to use your own Claude login. A refusal from your own Claude
plan or Anthropic API key names that account instead.

When your plan's limit is reached, the card says until when. Buying more
credits does not help while **Use credits after the plan limit** is off: press
**Use credits to keep going**, confirm, and the agent continues on your credits
(or send a message, for an agent that cannot resume). With no credits left, buy
some as well. Turn the setting off or on again on the LibraOS card in
**Settings → Account**. On a team, only the owner can change it.

LibraOS sometimes gives a plan **usage limit resets**. They show on the LibraOS
card under **Usage limit resets**, each with its expiry date. **Use reset**
restores the plan's 5-hour limit, its weekly limit, or both, at once; the
monthly allowance stays as it is, so a reset cannot help once the month is used
up. Each reset works once, and **History** lists the ones used or expired. On a
team, only the owner can use one; members see how many the team has.

### LibraOS plans

**Plans**, beside **Buy credits**, lists the plans LibraOS offers, with their price
and what each includes. **Subscribe** opens Stripe Checkout in your browser, as
buying credits does; the plans refresh when you come back to the app. Your plan
shows as **Current plan**, and **Manage plan** opens the LibraOS Console, where
you change or cancel it. A plan marked **Coming soon** cannot be chosen yet. The
out-of-credits card offers **See plans** too. To get there from anywhere, search
Settings for "plans" or run **See LibraOS plans** from the command palette. When
LibraOS has no plans to show here, **See plans** opens the LibraOS Console
instead, and the out-of-credits card offers only **Buy credits**.

### On a LibraOS team

If you sign in as a member of someone else's LibraOS team, the team pays for
your Gateway use. The **LibraOS** card and the Gateway panel show the team's
plan and the limit the owner set for you as a share of the plan's monthly
allowance, with how much of it you have used and when it resets. There is no balance, **Buy credits** or **Plans**: only the
team's owner buys credits or changes the plan. When you reach your limit, a
Gateway agent's turn stops with **Your limit on your team's plan is reached**;
ask the team's owner to raise it. Past your limit, automatic tasks run on this
machine instead of a Cloud Worker.

With **Custom endpoint**, enter a gateway URL with or without a trailing `/v1`.
Without a name, the gateway is named after the URL's host, such as
`gateway.example.com`. Settings → Providers lists it under **Your gateways**.
Choose **Both** to use one URL and key with Claude Code, Codex, opencode, and Pi.
**OpenAI** supports Codex, opencode, and Pi. **Anthropic** supports Claude Code
and opencode. A key is required for **Both** and **Anthropic**. If the model list
can't be read, enter the **Model ids** yourself.

A gateway whose certificate comes from your organization's own certificate
authority works once that authority is in this computer's certificate store
(Keychain on macOS, the Windows certificate store, or the system bundle on
Linux). You don't need to restart the app: adding the gateway or refreshing its
models reads the store again. If the authority isn't there, the app says the
gateway's certificate isn't trusted.

After saving one format, use the action below the form to add the other format
to the same gateway. In the model picker, look for the gateway name to select
the instance that uses it.

When the gateway says which agents may use a model, each model is offered only
with those agents: a model held to Claude Code shows only under Claude Code, one
held to Codex only under Codex, and a Gemini model served only on Gemini's own
API only under Antigravity. Antigravity then lists the gateway's Gemini models
and is ready to use with the gateway's key, without a separate **Connect**.
Picking a model in the gateway's tab runs it on its maker's agent when that
agent may use it: Claude models on Claude Code, GPT models on Codex, and Gemini
models on Antigravity; point at the model to choose another of its agents.
Embedding and reranker models are not offered for chat. A gateway added with an
older version is read again once when the app starts; Settings → Providers →
**Refresh provider status** reads it again at any time.

When LibraOS Gateway or a custom gateway offers tools, such as making an image
from text, new Claude Code, Codex and opencode threads can call them. The app
looks for them when you add the gateway or refresh its models; a gateway with
none adds nothing. The agent sends the gateway's key with each tool call, never
in a prompt. To turn the tools off, see [Connectors](customize.md#connectors).

A gateway runs through its agents, so its Claude Code source needs Claude Code
installed on that computer. Until it is, the model picker shows that source as
needing Claude Code, and **Install** opens the step that installs it. The same
holds for Codex and opencode.

**Engine team server**, in the Settings sidebar, takes an **Engine invitation link**
from a self-hosted LibraOS Engine team server and enrolls this device with it.
Connecting needs maintenance access to the environment. It is not how you join a
LibraOS team: if you paste a LibraOS team invite there, the page tells you to open
it in your browser and offers to sign in to LibraOS.

### Hosted knowledge base

With LibraOS connected and [LibraOS Engine](workers.md) set up, **Hosted knowledge base**, in
**Settings → Providers** and at the top of **Customize → Connectors**, keeps a
copy of LibraOS Engine's records in your LibraOS workspace. Search and ask then find them from any
agent connected to LibraOS Engine (Claude Code, Codex, opencode or Pi) and from your other machines.

**Turn on** first shows what would be uploaded: the pull requests, issues, test runs, handoffs and
session summaries in the whole ledger on this computer, for every repository, with their number and
size. Nothing is sent until you choose **Upload and turn on**. Handoffs and session summaries can
include code, paths and excerpts of conversations. If LibraOS Engine does not know your workspace's
address yet, type it; Console's API keys page shows it. LibraOS Engine uploads with the LibraOS
key it already holds for Cloud Workers; LibraOS Next never reads that key.

While it is on, the row shows how many documents your workspace holds and their size. **Turn off**
stops the uploads. The copy already uploaded stays in your workspace unless you also choose to
delete it; to delete it later, run `libraos-engine cloud disconnect --delete` in a terminal.

When it cannot be turned on, the row says why: LibraOS Engine is not set up, its End User
Agreement is not accepted yet (run `libraos-engine init` in a terminal), LibraOS Engine is too old
(`libraos-engine upgrade`), your key lacks the knowledge scope (change the key on Console's API keys
page), or a local Runtime is configured, which LibraOS Engine searches instead. Turning it on or off
needs maintain access to the environment. On a phone, the LibraOS Engine screen shows the same
state, or why it is unavailable; turn it on or off on your computer, where the upload is previewed.

## The `lnext` command

In the desktop app, when the `lnext` command is installed but its folder is
not on your `PATH`, the page offers **Add to PATH**, which adds one line to your
shell's startup file ([Install](./install.md#the-lnext-command)).

## Projects

LibraOS Next finds directories that Claude Code, Codex or Pi has used. Git repositories
are listed first, newest activity on top. When the remote is on GitHub, the
group shows the repository as `owner/name`. Clones with the same remote share
one group. Directories that are not git repositories sit under "Other folders".

The page offers git repositories active within the last 30 days with at least
three conversations, already checked. Projects already in LibraOS Next are not checked
again. Uncheck the box to start without them, or
select **Review all** to pick from everything found, with "Select all" and
"Select none". Linked worktrees of bare repositories
can be offered as separate projects. Conversations in other linked git worktrees
count toward their main checkout, so a repository is offered even if you only
worked in its worktrees. Codex scratch directories under `Documents/Codex`, and
anything under `Downloads` are not offered.

A large or malformed history can reach the scan limit. LibraOS Next keeps the
projects it found and warns when projects or conversations may be missing.

Imported projects include Claude, Codex and Pi conversations active within the last
30 days. You can continue those conversations in LibraOS Next. Pi is off by default:
open **More agents** and select **Turn on** next to Pi, and the page looks for
its sessions too. Pi sessions
are read from each enabled Pi provider's session directory, which follows
`PI_CODING_AGENT_SESSION_DIR` and `PI_CODING_AGENT_DIR` in its environment. A
Pi conversation imports its active branch, the one Pi reopens.

Conversation import is best effort. LibraOS Next keeps the first user prompt and the
newest remaining visible user and assistant messages, with 200 messages total.
It omits tool activity and attachments. For Codex, it omits generated setup
context only when a canonical user event and a valid shared turn ID identify the
same user turn. Ambiguous legacy or response-only context stays in the imported
conversation so LibraOS Next does not remove user text. For Claude, slash commands
and `!` shell commands appear as you typed them; their output, background task
notifications and interruption markers are left out, and a conversation that
only ran commands such as `/clear`, with no reply, is skipped. It reads one
conversation at a time and skips files larger than 4 GiB. It also skips a conversation when the
message text and metadata it keeps need more than 32 MiB of memory. Tool output
does not count toward that limit. It skips a conversation with more than 100,000
records every time, so opening the page again does not import it. It ignores
malformed records and conversations with no messages, such as a session opened
in an editor but never used. It skips unreadable or unparseable conversations.

Each import attempt reads up to 100 conversations and 4 GiB per project.
Conversations with no messages count toward the 4 GiB but not the 100. To
continue a large batch, open the Welcome page again and pick the project in
**Review all**. Completed conversations are not imported again. You can continue
without the remaining history.

You can start without importing. While an import runs, LibraOS Next stays on the
Welcome page. If you quit, open the Welcome page again from **Settings → About**; the
projects you started stay checked.

# Cloud workspaces

Workspaces are a preview. A workspace is a machine in the cloud with LibraOS Engine inside it. It
keeps running when this computer sleeps or is off, and it is billed by the hour up to a spending
limit you set. You open one from **Machines**, in the account menu at the bottom of the sidebar,
or as **Open Machines** in the command palette. The **LibraOS Engine** page links there too.

Use a workspace when you want a machine that stays between tasks, with its own disk, credentials
and terminal. A worker on your machine uses this computer, and a
[Cloud Workers](./workers.md#start-a-task) task runs on LibraOS and delivers a branch.

## What you need

- **LibraOS Next 0.7.1 or later.** Workspaces need LibraOS Engine v0.1.33 or later, which the
  installers include. Under **Machines**, the **Cloud workspaces** section lists workspaces once
  LibraOS Engine is set up on this computer, and shows nothing with a LibraOS Engine from before
  workspaces. In 0.7.2 and earlier the same section sits at the bottom of the **LibraOS Engine**
  page as **Workspaces**, with the gateway key form inside it.
- **A LibraOS account, or a gateway of your own.** Signed out, the section says "This needs a
  LibraOS account" and offers **Sign in to LibraOS**. To use a gateway of your own instead, see
  [Where workspaces run](#where-workspaces-run).
- **A Computing Gateway with workspaces turned on.** When the gateway has them off, the section
  says "The connected Computing Gateway has workspaces turned off." and offers no way to open one.

## Where workspaces run

The **Cloud workspaces** section says where a new workspace opens: on LibraOS Cloud, billed to
your LibraOS account, or on a gateway of your own. Choose **Change** there, or open
**Settings → Workspaces**.

To use your own gateway, choose **Use your own gateway**. Pick a gateway you already saved in
Providers and choose **Use this gateway**, or pick **Another gateway**, enter its **Gateway
address** and **Gateway key**, and choose **Save key**. The key goes to LibraOS Engine and isn't
kept by the app. After **Remove key**, new workspaces open on LibraOS Cloud when you're signed
in; workspaces already open stay on the gateway that opened them.

If your company runs LibraOS on its own gateway (Enterprise), signing in to LibraOS sets that
gateway up here, with no address or key to enter. **Settings → Workspaces** then names your company
gateway and says it was set by your LibraOS account. The key lasts a day and renews itself while Next
runs. If your computer was off or asleep for longer, your workspaces close until Next runs again:
it then gets a new key and opens them by itself. Signing out, or switching to another team, removes
the key. A gateway key you enter yourself is never replaced unless you say so. Once you save or
remove one here, your company's comes back when you choose **Use your company gateway** on this page,
or sign in again. If LibraOS Engine holds a key of your own, Next asks before it replaces that key.
Keep a copy if you still need it.

If you are signed in to LibraOS but LibraOS Engine on this computer isn't connected to your
account yet, the section says "Sign-in didn’t finish on this computer" and offers **Finish
sign-in**, which asks once in your browser.

## Open a workspace

With no workspace yet, the **Cloud workspaces** section shows the form for a new one. Otherwise,
choose **New cloud workspace**.

1. Enter a name: lowercase letters, digits and hyphens, starting with a letter or digit.
2. Optionally give a GitHub repository as `OWNER/REPO` in **Repository to check out (optional)**.
   It starts on the current project's repository when that is on GitHub.
3. Set the **Spending limit**, for **a day** or **a month**. It starts on LibraOS Engine's default.
4. Choose **Open workspace**. Starting the machine and LibraOS Engine inside it takes a few minutes.

Under the fields, the form shows the price for an hour while running and the amount available. It
also names this computer's git name and email, which commits inside use "unless LibraOS Console
gives the workspace its own."

If this computer is signed in to GitHub, you can tick **Bring GitHub sign-in (account) into this
workspace**, where the label names your GitHub account. It is never ticked for you. With the tick,
this computer's GitHub token is copied inside, and it "works for tasks inside until you remove it
there or remove the workspace."

Right after it opens, the workspace lists anything **Still to set inside**, with the command to
run on this computer or in the workspace's **Terminal**. These notes show only until you leave the
page, reload it, or act on a workspace again, and aren't shown later.

The repository is checked out for you, and the workspace says when it "is checked out". That needs
a GitHub sign-in inside: the tick brings one in. Without it, choose **Sign in to GitHub** under
**Credentials** and the repository is checked out right after. If you signed in another way, choose
**Check out**.

If the checkout fails, the workspace shows why. Choose **Try again**, or run the command it shows in
**Terminal**. Both are safe to repeat.

## Use a workspace

A running workspace's row has **Save** and **Remove**, and **Terminal** and **Ports** below it.
Press the workspace's name for its details: **Open dash**, **Credentials** and **Allow AI
sessions**.

- **Terminal** opens a shell inside the workspace, below its row. **Close terminal** ends it, and
  so does leaving **Machines**.
- **Ports** lists what is listening inside, read when you open the panel and on **Refresh**.
  **Forward** gives a port an address on this computer, with **Open** and **Stop forwarding**. It
  listens on `127.0.0.1` of the computer that runs LibraOS Engine, so only that computer reaches
  it, and **Ports** is offered only in the desktop app on that computer or on a page opened at a
  localhost address. A forward stays up after you hide the panel, until **Stop forwarding**, until
  the workspace stops, or until LibraOS Next on that computer quits or restarts.
- **Open dash** opens the workspace's own task board. In the desktop app on the computer that runs
  LibraOS Next, it opens in your browser. From any other client, the workspace says the dash runs
  on that computer and gives its address there. It runs until you choose **Close dash** or leave
  the page.
- **Credentials** shows the **Git identity**, **GitHub** and **Model** set inside and where each
  comes from. They stay inside through save and wake until you clear them, and nothing is shown
  back once saved. GitHub is optional, and "Needed for private repositories, pushes and pull
  requests": [sign in to GitHub](#sign-a-workspace-in-to-github), or choose **Use this computer’s
  GitHub sign-in** to copy that one in. A model key is optional too, because LibraOS Engine gives the workspace a key of
  its own from the gateway. To use another, choose **Use my own key**, or run `claude` or
  `codex login` in **Terminal** to sign in to a subscription inside.

## Sign a workspace in to GitHub

A private GitHub repository, a push and a pull request need a GitHub sign-in inside the workspace. A
public repository doesn't, and nothing asks before one is needed.

**Sign in to GitHub** is beside **GitHub** under the workspace's **Credentials**, and in the chat when
a message or **Continue in Cloud** waits for it:

1. Choose **Sign in to GitHub**. A one-time code appears.
2. Choose **Copy code**, then **Open GitHub**, and enter the code there. It lasts 15 minutes.
3. Once GitHub has it, the app says "Signed in to GitHub as" and your account. A message or move that
   waited goes on by itself.

The sign-in is made and kept inside the workspace: it doesn't pass through LibraOS or this computer.
If the workspace has no git name and email yet, it takes them from your GitHub account, with GitHub's
no-reply address.

If that account can't open the repository, the app names the repository, and you can **Sign in as
another account**. GitHub signs in the account your browser is signed in to there, so switch accounts
on GitHub first. **Cancel sign-in** ends it, and the code then signs nothing in. A workspace that has
its GitHub access from LibraOS Console keeps that, and shows no sign-in button under
**Credentials**.

## Run a new thread in the cloud

In the LibraOS Next app, a new thread's **Run on** menu has **Cloud**, **Local** (this computer)
and **Other machines**. Pick **Cloud**, type, and
send: Next opens your cloud workspace (or wakes it if it is saved) where
[new workspaces open now](#where-workspaces-run), connects it as a machine, puts
the project there at the branch you chose, and starts the thread in it. (For a folder that isn't in
Git, see [A folder without Git](#a-folder-without-git).) A line above the message
box says what it is doing, and if a step fails it says why with **Retry**; your message stays in
the box, unsent. **Retry** only gets the workspace ready again: once it is, press **Send** again, and
the message goes as the box shows it then, with the model chosen then. If you edit the message,
change its models or pick something else in **Run on** while it gets ready, nothing goes to the
cloud until you send again. The same holds if the model you chose isn't ready on the workspace once
it is up: your message never goes to another model instead.
If LibraOS Engine needs its agreement accepted on this computer before it opens a workspace, Next
shows you the agreement when you send, also when a newer version replaced the one you accepted.
Choose **Accept and continue** and your message goes on by itself; nothing else has to be set up.
With **Not now** nothing is opened and your message stays in the box, with **Read the agreement**
beside it.
The first connection signs the workspace in to your LibraOS account with no step of yours, on
LibraOS Cloud and on the company gateway your LibraOS account names. When LibraOS can't do that (for
example, the workspace is on another gateway, or this app's sign-in is from an older version), it
asks you to approve the workspace's sign-in in your browser, which opens by itself.

**Cloud** follows **Settings → Workspaces**. With a gateway of your own set there, it uses only
workspaces on that gateway, and opens one there when there is none. After **Remove key**, it uses
only LibraOS Cloud ones. It never wakes, changes or removes a workspace of the other place, and goes
back to the one it used when you change the setting back. When a workspace elsewhere is already
named `cloud`, the new one gets the next free name, such as `cloud-2`. Threads that already run on a
workspace stay there. If LibraOS Engine can't say where new workspaces open, nothing is opened or
woken, and your message stays in the box with the reason.

The thread runs with the model you chose in the message box. Connecting gives the workspace its own
LibraOS key, so LibraOS models work there with no step of yours. Background workers in the
workspace run on the same key, unless they already have a key or a Claude or ChatGPT sign-in of
yours there; if they still can't run, the **Background workers** line in the sidebar says so and
offers **Set up workers with your LibraOS key**. They also need a Git name and email, which you set
under the workspace's **Credentials**; until then the line reads **Optional**, because chats don't
need them. A workspace that has no key (one
connected with an older Next, or whose key was revoked) gets one when Next reaches it again: on
**Wake**, or when it comes back after the connection dropped. On a Cloud workspace the model picker
always lists the LibraOS models this computer has; if the workspace doesn't have them yet, sending
gets it its key first, then sends with the model you chose. If you move a new thread to another
machine in **Run on** or change its models meanwhile, the message stays in the box until you send
it again.
A workspace opened on your own gateway gets no LibraOS key: its models come from that gateway, with
the key the workspace already has for it, and appear in the model picker under the gateway's name;
new threads there start on one of them. If you chose no model, a thread you send to such a workspace
uses its default model. A LibraOS model you chose goes out as the same model on that gateway. If the
gateway doesn't have it, your message stays in the box until you choose one of that gateway's models
and send again. That key is renewed when the workspace wakes, after you sign in to LibraOS again or
switch teams, and when you send a chat there and its models are missing; the models follow it with
no step of yours. If they still haven't appeared, the message box says so: choose **Retry**, and if
that doesn't help, save the workspace on **Machines**, then wake it. A workspace connected to your own gateway by an older Next
moves over the next time it connects or wakes, and the LibraOS key it was given is revoked.
Chat titles, commit messages and other generated text there use a small model of your gateway, or its
default model when it lists no small one. They never go to another account you signed in to there
unless you choose it; with no model of your gateway ready, a chat keeps your first message as its
title. To use another, choose it on that workspace in
**Settings → Threads → Text generation model**; resetting that setting goes back to your gateway's
model. The model picker there leaves out agents that aren't
on your gateway and that nobody set up, such as OpenCode with its free models. Sign in to one, or
turn it off and on again in **Settings → Providers**, and it is listed.
The key is named "LibraOS Next in
workspace" and the workspace's name on the **API keys** page in LibraOS Console, where you can
revoke it. **Disconnect** and **Remove** revoke it too. If LibraOS refuses, the app names the key,
with the first characters the API keys page shows beside it, for you to revoke there, and keeps
naming it, even after it restarts, until you choose **It’s revoked**. If the workspace (or any machine you move a new thread to) doesn't have
the model you chose, the message box says what is missing, with **Retry**, and sends nothing. It
never switches to another model by itself, so choose another one there if you want to go on without
waiting. A Claude or ChatGPT subscription signs in on each machine, so the model picker says when
the cloud workspace needs that sign-in and opens it there.

With your company gateway set up by your LibraOS account, new threads in the LibraOS Next app run on
**Cloud** unless you choose another place in **Run on**, which Next then keeps for that thread, or the
thread is in [a folder without Git](#a-folder-without-git). Your
company sets the spending limits, so there is no price or limit to confirm. If you send before the
gateway is ready, the line above the message box says it is being set up, and your message goes once
it is. If LibraOS Engine is set to another gateway, nothing is opened there and your message stays in
the box.

If a gateway key of your own is set on this computer, new threads run on this computer until you pick
**Cloud**. A message you send there waits, and the line above the message box says that your key is
the reason. Choose **Use your company gateway** to replace the key, after a confirmation, or **Use
your own gateway** to run the thread there and keep it.

The owner of an Enterprise team can turn off LibraOS models on the team's own computers. A chat
already on this computer that uses a LibraOS model then doesn't send any more: your message stays in
the box, and the line above it says why. **Run on** says so under **Local**, which you can still
choose for a model on your own Claude or ChatGPT account. When the owner turns the models on again,
the chat can go on here, without a new sign-in.

If your team is on a company gateway that gives out keys for workspaces, the LibraOS Next desktop app
also takes you to Cloud: new threads start on **Cloud**, also where you had chosen this computer
before, and **Continue in Cloud** takes a chat and its message there. Without such a gateway, and in a
browser, there is only **Choose model**, for a model on an account of your own.

The message box shows the model such a thread runs on. Once your workspace has been connected, the
model picker lists the models of your company's gateway. If you haven't picked one, a new thread
starts with the default model set for its project, else with the model you last used on **Cloud**,
else with LibraOS's default model, or with the gateway's first model if it doesn't have that one.
Before there is a workspace, the picker lists the LibraOS models of this computer, and your message
goes out with the same model from your company's gateway, at the same effort. If the gateway doesn't
have that model, your message stays in the box, and the app says which model is missing so you can
choose another.

A model you picked stays picked while your workspace reconnects and loads its models. If you send
before that model is ready, your message waits, or it stays in the box and the app says why. It never
goes out with another model instead.

If your workspaces aren't on a company gateway, you set the limits yourself: the first time you pick
**Cloud**, Next shows what the workspace costs an hour while it runs, that models are billed
separately, and the daily and monthly limits ($2 and $20 unless you change them). On a gateway of
your own, it adds that model use counts towards those limits. If you send on **Cloud** before LibraOS
has said whether you are on a company gateway, Next waits for that, and shows you the price and
limits then if they are yours.

### A folder without Git

**Cloud** gets the files of a project through Git. A folder that isn't in Git, such as a folder of
documents, or a Git folder that was never published (one without a Git remote), goes there as a copy
instead. The copy is in your cloud workspace, and Next keeps it and the folder on this computer the
same.

The first time you send a message to **Cloud** in such a folder, Next asks **Copy to Cloud** or **Run
on this computer**. It shows how many files would go, their size, and what stays. Your message goes
once you answer. Next remembers the answer for the folder.

- **What the agent changes comes back by itself.** After each reply that changed files, a line in the
  chat says what was saved, such as "Saved 2 files to client-docs". Choose a file's name to open it
  on this computer.
- **What you change goes there first.** Before each message, your latest files go to the copy. If they
  can't, your message isn't sent yet: Next says why, and you can **Send anyway** or **Try again**.
- **Undo** on that line puts back the files as they were before that reply. If you have edited one
  since, Next asks first. Earlier versions are kept for up to 30 days, fewer for very large changes.
- **If you and the agent both changed a file, both versions are kept.** Yours stays as it is, and the
  one from Cloud is saved beside it, such as `quote (from Cloud).txt`.
- **A document you still have open** when its file is replaced isn't lost either. In most programs you
  can go on and save, also days later: a few minutes after you save, Next puts your version beside the
  new one, such as `quote (recovered).txt`.
- **A file the agent deletes stays in your folder** until you choose **Delete here too**. **Keep** puts
  it back in the copy.
- **A file that is open in another program**, such as Word, is saved once you close it there. The chat
  names it until then.

Some files never leave this computer: `.env` and other files that can hold passwords or keys, what a
`.gitignore` file leaves out, `node_modules`, and files that programs make for themselves. A result
too large to come back (over 50 MB) stays in the workspace, and the chat says so.

If this computer or the workspace is asleep when a reply ends, the changes are saved once both are
there again. A sleeping workspace isn't woken for it. If a workspace is removed, your folder is whole,
and Next names what may not have come back.

The folder and its copy are one project in the sidebar. To change where its new chats run, or to stop
saving changes back, open the project's settings and look under **Cloud**. When you stop, the folder
and the copy both keep their files. If you open the workspace from another computer, you see the
same chats there, without these lines: the files are saved only to the computer that has the folder.

A thread runs on this computer, with a line that says why, when its folder can't be copied: it is over
50 MB or 10,000 files, or it is your whole home folder, a whole drive, or all of a folder such as
Documents. Add only the folder you work in. If you pick **Cloud** for such a folder yourself, your
message isn't sent right away: **Run on this computer** sends it from here, and **Send without the
files** starts the thread in the workspace's home folder, where it can't read or change your files.

If the copy can't be made, for example because the workspace runs an older Next that can't be updated
while a chat runs there, your message stays in the box with the reason, **Try again** and **Run on
this computer**.

If you send before Next knows whether the folder has a Git remote, your message waits until it does.
If Next can't find out, it says so, and **Run on this computer** sends your message from here.

You don't need Git on your computer to work in an ordinary folder. Next needs it only to take a
project that is in Git to **Cloud**: without it, a new thread in that project runs on your computer
and the message box says that Git isn't installed. Once you have installed Git, Next notices within
a minute.

A **No project** chat has no folder of yours, so it can run on **Cloud** as any other thread and stays
a **No project** chat there. It goes there by itself only when your company's new threads run on
**Cloud**. With an account of your own it starts on your computer until you pick **Cloud**.

A GitHub repository is checked out in the workspace as [above](#open-a-workspace), so it needs a
GitHub sign-in there if it is private. Without one, your message waits, with
[**Sign in to GitHub**](#sign-a-workspace-in-to-github) beside it, and goes out once you are signed
in. If the checkout fails, the line says why and **Retry** tries again. A checkout already there is kept, and your branch is checked out in it only when it has no
uncommitted changes.

Once your workspace is connected, it shows as **Cloud** everywhere in the app, and picking **Cloud**
runs the thread on it right away when the project is already there. **Machines** still shows the
workspace's name and its own host name, for support. With more than one workspace, the one
**Cloud** uses now shows as **Cloud** and the others by their names.

**Other machines** lists your other machines, even when the project isn't on them yet: pick one
and the project is cloned there when you send. A machine that can't take the project says why,
such as **Not connected**. **Cloud workspaces…** at its end opens **Machines**, where you manage
workspaces.

### When you switch accounts

A cloud workspace belongs to the account that opened it. After you sign in as someone else, or
switch to another team, **Cloud** uses a workspace of the account you are in now, and opens one when
there is none. If the name `cloud` is taken on this computer, the new one gets the next free name,
such as `cloud-2`. The message box goes by this account too: it lists the models of its workspace,
and the model you last used on **Cloud** is the one you used with it. Nothing of the other account
is woken, updated, changed or removed.

If your company runs your models on its own gateway, a team you switch to needs a sign-in of its own
before **Cloud** works there. A line by the message box says so, for example **Cloud needs a
sign-in for Acme**, with **Sign in** beside it. Your browser opens LibraOS, where you approve the
sign-in. LibraOS Console has to be on that same team when you approve. If it is on another one, Next
changes nothing and asks you to switch there and try again. After the sign-in Next sets up **Cloud**
by itself.

A message you send before that waits in the box and goes out once **Cloud** is ready. Nothing goes
to a workspace of the team you were in before. If you don't want to sign in, choose this computer in
**Run on** and send from there. When you switch back to the team this computer is signed in to,
**Cloud** works again without a sign-in. A team you only view has no **Cloud**, so Next doesn't ask.

After you sign out or switch, Next disconnects from the other account's workspace. Its chats stay in
the list as offline, and what was running there goes on. Open such a chat and Next says which
account to sign in to. Once you do and LibraOS Engine is set up for that account again, the
workspace is connected again and its chats go on. A workspace on a gateway whose key you entered
yourself stays connected, because it goes by that key and not by your LibraOS account.

A project of the other account's workspace stays in the list too. When you start a new thread from
it, **Cloud** gets the project's repository in your own workspace, and asks for a
[GitHub sign-in](#sign-a-workspace-in-to-github) if it needs one. If Next doesn't know the project's
repository, your message isn't sent. A line by the message box says that the project is in another
account's cloud workspace, and **Send without a project** starts the thread in your own workspace
without the project's files. The same goes for a project whose workspace was removed.

The copy of a [folder without Git](#a-folder-without-git) belongs to the account it was made in. In
another account, a new thread in the folder asks you first, and then gets a copy of its own in that
account's workspace. The first copy isn't changed, and its changes are saved to the folder again once
you are back in its account.

## Continue a chat in the cloud

If your company runs your models on its own gateway, a chat you already have on this computer can
go on in your cloud workspace. Choose **Continue in Cloud** under the message box, in the thread
details, or from the thread's menu. The app opens or wakes your workspace, moves the chat there with
its messages, images and files, and shows it there. If a reply is still being written, the chat moves
once it is done. Nothing runs in the cloud until you send the next message.

- **Models.** The chat keeps its model, from your company's gateway. If your company runs that
  model in another agent, the chat goes on in that agent, and the app says so first. If the gateway
  doesn't have the model, you choose one it has.
- **Your own Claude or ChatGPT account.** A chat that uses it asks how to go on: with **Company
  models**, which use your team's plan, or with **My own account**. The first time, you sign in to
  that account in the workspace, in your browser. The sign-in on this computer is never copied. If
  the workspace is signed in to another account, the app names both and you choose.
- **Projects.** The cloud gets a project's files through Git, so the project needs a Git remote.
  Commits you have not pushed and uncommitted changes go along. A private GitHub repository needs a
  GitHub sign-in in the workspace: the app offers
  [**Sign in to GitHub**](#sign-a-workspace-in-to-github) when it is missing, then goes on. A chat without a project takes its files with it. A chat
  in [a folder without Git](#a-folder-without-git) takes a copy of the folder along, and what the
  agent changes there is saved back to the folder. If the folder can't be copied, the chat stays on
  this computer, and the app says why.
- **Files.** The agent there can open every image and file that came along, also one from an early
  message. A file that stayed here is named in the chat.
- **An older workspace.** After you update this app, a workspace that is already connected may still
  run the version from before. The app updates it when you continue a chat there, or send one to
  **Cloud**, as long as no chat is running in it. While one is running, the workspace stays as it is,
  and the app says before the move that the images and files stay here. If the update fails, the chat
  goes on with the version that is there.
- **Messages not sent yet.** If messages are still queued in the chat, the app shows them before the
  move. Their text goes to the message box of the chat in the cloud, in the same order, and you send
  it there. Images, files and quotes attached to them don't go along, so add them again there. A
  message you send while the chat is moving, or while it waits for a reply, keeps the chat here.
- **What stays here.** Files Git ignores, changes to `.env` files, and `node_modules` stay on this
  computer, and the chat names those Git doesn't ignore. A very long chat takes its newest messages,
  and very large attachments stay; the app says so before the chat moves.

You can cancel until the chat itself starts to move. If a step fails, the chat stays here as it was,
with its queued messages, and **Retry** goes on from there. A chat can't move back to this computer yet.

To reach your workspace, this computer becomes one of its devices, which counts toward your plan's
devices. It stops being one when you remove or disconnect the workspace, sign out of LibraOS, or
sign in with another account.

## Start a task in a workspace

Once this computer has opened a workspace, **Run on** in
[**Hand to a worker**](./workers.md#start-a-task) lists **Workspace** and its name for each one.
The task runs in the workspace's own checkout of the repository and uses the workspace's sign-ins,
so this checkout's branch, git identity and worker sign-in aren't checked. Unless you choose a
worker, the task starts with the agent from your settings. A saved workspace can be chosen too:
the picker says "saved: Start wakes it".

The workspace's tasks show in **Background tasks** under "In workspace" and its name. Open a row
for the task's state, check result, branch and cost. Looking at tasks never wakes a saved
workspace: the list then shows what the workspace last reported, and says so.

## Use a workspace from your phone and other computers

**Connect as machine**, on a running workspace's row in the desktop app, starts LibraOS Next inside
the workspace and adds it as one of your machines. Sign in to LibraOS in this app first: the
workspace joins the same account, signed in by the app with no step of yours. If LibraOS can't sign
it in that way, your browser opens to approve the workspace's own LibraOS sign-in: check that it
shows the same code as the app, and approve it with the account this computer is signed in to.
After that, every phone and computer signed in to your LibraOS account
lists the workspace and opens it, even with this computer closed. A saved workspace shows as offline
there until you wake it: **Wake** in this app starts LibraOS Next inside again. If it was woken some
other way, or LibraOS Next inside stopped, its row offers **Reconnect**, which starts it again with no
new sign-in.

If your LibraOS sign-in ended, for example because an admin signed this computer out, your workspaces
go offline with it. Sign in again, and the app connects your running workspaces again by itself: the
chat says **Reconnecting…**, then you can send. A saved workspace stays saved until you send a message
or wake it. If a chat still says that its workspace is reconnecting, choose **Retry now**: your browser
opens if the workspace needs your approval. Chats, unsent messages and files stay.

Each connected workspace counts as one of your plan's computers. When they are all in use, the app
says so and links to My computers in LibraOS, where you can remove one.

A workspace whose home was copied from another computer (this one included) gets a new identity of
its own when you connect it, so the other computer and the phones paired with it keep working.

**Disconnect** removes the workspace from your account's machines, revokes the LibraOS key it was
given (and takes it out of its workers' settings while it runs), signs it out, and stops LibraOS
Next inside. Its disk and work stay, and so does a model key you set there yourself. It shows on a saved workspace too, so you can remove one you
can't wake. The button says **Disconnecting…** until LibraOS confirms the removal; the app keeps
asking, even after it restarts, and then removes the workspace from this app's machines. If it can
no longer ask, it says so: remove the workspace on My computers in LibraOS, then choose **Connect
again** on its row if you want it back.

If that earlier connection was made with another LibraOS account, **Connect again** connects the
workspace to the account you use now. Machines keeps naming the earlier connection, and the account
it used, until you remove it there.

## Allow AI sessions

**Allow AI sessions**, in a workspace's details, decides whether your own AI sessions on this
computer may use that workspace. With it on, they can check on it, start and follow tasks, run
commands inside it that can read the keys you put there, forward its ports, and save or wake it.
Removing it, its spending limit and its credentials stay yours.

Turning it on shows LibraOS Engine's own text about what this allows. Read it and choose
**Allow**. Turning it off takes one click and asks nothing. An AI session can't change this
setting itself.

## Save, wake and remove

- **Save**, on a running workspace's row, stops the machine and keeps its disk. The gateway also
  saves a workspace that is left idle for 30 minutes, and one that reaches its spending limit.
  While an agent's turn runs in one of the workspace's threads, the workspace is in use, even with
  this computer closed, so it isn't saved midway. A turn waiting for your answer to an approval or
  a question doesn't count. In the LibraOS Next app, a thread whose workspace is saved says
  **Saved while idle** instead of reconnecting. Send a message, or choose **Wake** (or **Retry
  now**): your message waits as queued and goes out once the workspace is back. If the wake is
  refused, for example at the spending limit, the line says why and your message stays in the box,
  unsent: choose **Wake** again, and press **Send** again once the workspace is back. If you edit
  the message, change its models, or move a new thread to another machine or project or pick
  something else in **Run on** meanwhile, the message stays in the box and goes nowhere until you
  send it again. The same holds if the workspace doesn't let this connection change threads, or if
  the model you chose isn't ready on the workspace when it is back: it never goes to another model
  instead.
  The phone app doesn't wake a workspace yet: wake it from the computer first.
- **Wake**, on a saved workspace's row, starts it again, and a workspace connected as a machine
  becomes reachable again.
- **Remove**, on the row, asks first. "Its machine and disk are deleted, with any work not pushed.
  Saved snapshots, pushed branches and pull requests, usage records, and credentials copied into it
  until you revoke them stay." A workspace connected as a machine is disconnected first. If
  LibraOS can't be reached at that moment, the workspace is still removed and the app keeps asking
  LibraOS to remove it from your machines, even after it restarts. If LibraOS can no longer be
  asked, Machines names its earlier connection with a link to My computers: remove it there, and
  the line goes once your account no longer lists it, or when you choose **It’s removed**.

## Costs and limits

Every price and amount in the section comes from the gateway; the app sets none. Each workspace
shows the price for an hour while running, the spending today and this month, and the spending
against the daily or monthly limit.

On a gateway of your own, the limit counts model use as well as machine time, so set it for both.

At the limit, the gateway saves the workspace and keeps its disk. Its state then reads **Saved at
the spending limit**, and it says to "wake it once the limit allows more, or raise the limit in
Engine’s config.toml." In that state its row offers only **Remove**, with no **Wake**, and its
details still have **Allow AI sessions**. The app has no control that changes an open workspace's
limit.

## Workspaces on a phone

In the LibraOS Next [mobile app](./install.md#mobile-app), open the computer under
**Environments** in settings and choose **LibraOS Engine**. Its **Workspaces** section lists that
computer's workspaces with their state, repository and spending. **Open** shows a running
workspace's terminal, **Wake** starts a saved one, and **Save** asks before it stops one.
Everything else stays on the computer: opening a new workspace, removing one, ports, the dash,
credentials and **Allow AI sessions**.

## If something goes wrong

- **The phone says "This LibraOS Engine has no workspaces."** The computer's LibraOS Engine is
  from before workspaces. The message says to update it on your computer with
  `libraos-engine upgrade`.
- **"Opened from another computer or another LibraOS Engine."** Manage it from there: the row
  has no actions here, and the workspace isn't offered under **Run on**.
- **"The task wasn’t started"**, because the worker doesn't trust the repository's folder in the
  workspace yet. Trust it once from the workspace's **Terminal**, as the message says, then choose
  **Start** again.
- **The connection ended while a task was starting.** Press **Start** again without changing the
  task: it never makes a second one.
- **"There’s no room left under your budget to run a workspace."** **Open workspace** stays off
  while the form says this.
- **"Removed" a workspace "from this computer, but the gateway didn’t confirm."** It "may still
  be running and billed: check your LibraOS account."

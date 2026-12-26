# Remote access

Drive LibraOS Next from your phone, browser at its server address, or another desktop app while your agents run on a host computer or server. The host must stay awake and running while you work.

## Name your environments

<<<<<<< HEAD
Environments use their machine's name. To rename one on every device, choose **Rename…** from its menu in **Settings → Environments**, run `lnext environment name "Big Box"` on the host, or set `"environmentName"` in its `userdata/settings.json`. Connected devices show the new name right away.
=======
T3 Connect links your host to your other devices without router port-forwarding. When a device can reach the host over your LAN or Tailscale, the desktop and mobile apps connect directly instead, which is faster and allows attachments up to 2 GB. This needs no setup. On Windows, allow T3 Code when Windows Firewall asks.

- **Desktop host**: Open **Settings → Sharing & access**, sign in, and turn on **T3 Connect**. Closing the desktop app's last window stops its local server unless you turn on **Settings → Labs → Keep running in tray** on Windows or Linux; then T3 Code keeps running in the system tray until you choose **Quit** from the tray icon. Use the [background service](./background-service.md) for unattended access.
- **CLI / headless host**: Run `t3 up` (or `t3 connect` / `t3 up --connect --lan --yes` for non-interactive scripts) and complete the printed sign-in link on any device. Check status with `t3 status [--json]`.
- **Other devices**: Sign in to the same T3 Connect account. Every environment on the account is added and connects by itself. To leave one out on a device, switch it off or remove it in **Settings → Environments**. A removed environment stays removed on that device until you add it again or sign out.

On Linux, **Keep running in tray** needs a desktop with a system tray. Without one, closing the window quits T3 Code.

While T3 Code is hidden in the tray, it can still notify you when a thread finishes or needs you. If notifications are off, choose **Turn on notifications** next to the setting.

### Add a machine without signing in on it

On the machine you want to add, run this command with a verified email address on your T3 account. Check the address carefully. Whoever owns it can approve the request and control this machine.

```sh
t3 connect --for you@example.com
```

Save the code the command prints. You can close the terminal. In the T3 Code desktop app, click the T3 Connect notification to review the request. The machine supplies its own name. Only select **Add machine** if the code matches the one you saved. The background service connects it automatically.

Closing the notification, selecting **Not now**, or rejecting a request mutes join notifications for this account on this desktop for 24 hours. Requests made during that time stay silent. To turn off these notifications, go to **Settings → General → Notifications → T3 Connect join requests**.

To review pending requests on any signed-in device, open your account menu → **T3 Connect**. Requests last up to 7 days and can expire earlier if the list fills up. If your request disappears before you approve it, run the command again and compare the new code.

Run `t3 connect request status` to check progress or `t3 connect request cancel` to withdraw the request. If setup fails after the machine uses your approval, run the command again and approve the new code.

### Name your environments

Environments use their machine's name. To rename one on every device, choose **Rename…** from its menu in **Settings → Environments**, run `t3 environment name "Big Box"` on the host, or set `"environmentName"` in its `userdata/settings.json`. Connected devices show the new name right away.

### Approve new devices

By default, any device signed into your T3 Connect account can connect. Turn on **Require approval for new devices** in **Settings → Sharing & access** on the host so new devices must present a short code (valid 10 minutes) that you approve from an existing device or via `t3 auth connect-device approve <code>`. Revoke devices anytime in **Settings → Sharing & access** or `t3 auth connect-device revoke <code>`.

### More machines with T3 Chat

Free T3 Connect accounts can link up to **3 host machines** (phones and browsers don't count). Link a paid T3 Chat account from your account menu → **T3 Chat → Link T3 Chat** to raise the limit to **10** (Pro) or **100** (Premier).
>>>>>>> upstream/main

## Pair over a LAN or private network

- **Desktop host**: Enable **Settings → Sharing & access → Network access** (restarts desktop) and create a one-time pairing link.
- **CLI host**: Run `lnext up --lan` (background service, which needs a release mirror in `LIBRAOS_NEXT_RELEASE_BASE_URL`) or `lnext serve --lan` (foreground), then run `lnext pair` to generate a QR code / pairing URL (`libraos-next://pair` opens directly in the desktop app).
- **Session lifetime**: Paired devices stay signed in while active; sessions unused for 30 days must re-pair.

### Reach one machine several ways

<<<<<<< HEAD
A host can have multiple routes (LAN, Tailscale, VPN, public URL, SSH). LibraOS Next automatically learns LAN and Tailscale routes when network access is enabled, connects over the fastest working route, and switches back to higher-priority routes when you return home. On Android, connections follow the saved order. Reorder or add routes in **Settings → Environments** (**Add route**).
=======
A host can have multiple routes (LAN, Tailscale, VPN, public URL, SSH, T3 Connect). T3 Code learns LAN and Tailscale routes from any host that has T3 Connect or network access on. It reconnects over the route that worked last, then moves to a higher-priority route once that one is connected, so switching never interrupts your session. Reorder or add routes in **Settings → Environments** (**Add route**).

Routes T3 Code finds for a machine you added through T3 Connect still sign in through T3 Connect, so they stop working within an hour if T3 Connect is unreachable. To make one independent, choose **Pair directly** on that route while you are connected through T3 Connect. The button appears only when the machine runs a T3 Code version that supports it; update the machine if you don't see it. The host then lists this device under **Sharing & access** like any paired device, and you can revoke it there. Signing out of T3 Connect, or switching accounts, removes these routes from the device.
>>>>>>> upstream/main

### Tailscale HTTPS

Join both devices to a tailnet with [MagicDNS and HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates) enabled (on Linux, grant [operator permission](https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission)).

- **Desktop**: Enable **Settings → Sharing & access → Tailscale HTTPS**. In WSL-only mode, sign in to Tailscale on Windows and keep WSL localhost forwarding enabled.
- **CLI**: Run `lnext serve --tailscale-serve` or `lnext pair --tailscale` (use `--tailscale-serve-port` if 443 is taken; remove with `tailscale serve --https=443 --set-path=/ off`).

### Balance new threads across machines

On web and desktop with 2+ connected machines, enable **Settings → Environments → Load balancing** (per client) to auto-select a host for new threads in shared projects. Set each machine to **Prefer**, **Normal**, **Less often**, or **Manual only**.

### Machines that are often offline

LibraOS Next learns which machines stay online. A machine that is online less than 22 hours on most days, such as a laptop, counts as often offline after two days of use. While another machine is connected or connecting, mobile loads without waiting for it and does not report it as failing to connect. Load balancing picks it only when no other machine can take the thread, also while it is online. There is no setting.

## Reach this computer through a relay

A relay lets a paired phone reach this computer from any network, with no VPN
and no open port: the computer keeps one outgoing connection to the relay, and
the phone connects to the relay when it is in use. Sessions are end-to-end
encrypted between the phone and this computer, so the relay passes them on
without being able to read or change them. It sees only which device talks to
which computer, when, and how much.

A phone gets in only when this computer lets it: by scanning a code from this
computer, or by being signed in to the same LibraOS account as this computer.
Signing in to some other relay is not enough.

### Connect a phone

Open **Settings → Phone** on the computer and scan the code with the LibraOS app
on your phone. The app is not in the App Store or Google Play yet (see
[Install](./install.md#mobile-app)). The code is ready when the page opens and
is replaced every few minutes. With remote access on, the app reaches this
computer from any network; without it, the phone has to be on this computer's
network. Without the app, the phone's camera opens the code as a link in its
browser, which pairs only where the phone reaches this computer's own address,
as in [Pair over a LAN or private network](#pair-over-a-lan-or-private-network).
If no code can be made, the page says why,
for example that too many were made in a short time, and **Show a new code**
tries again.

### Remote access with LibraOS

With a LibraOS account, the LibraOS Console runs the relay for you, and signing
in to LibraOS on the computer turns remote access on. The approval page in your
browser says so. The computer registers with the Console and connects within a
few seconds; nothing is copied by hand. It then appears under **My computers**
in the Console, and on a phone signed in to the same LibraOS account.

A phone signed in to your account reaches the computer without a code. The
first time it connects, the computer shows a notice naming the phone, with
**Revoke**. To decide each time, turn on **Ask before a new phone connects** in
**Settings → Phone**: a new phone then waits, the computer asks, and the phone
gets in after you choose **Approve**. Phones you already let in are not asked
again.

### From a thread or a terminal

Type `/remote-control` in a thread to reach it from your phone or the web. It
turns remote access on, as the switch in **Settings → Phone** does, and shows
whether the computer is connected, the LibraOS account, a code to scan and a
link that open this thread on the phone, and a link to it on the web when the
computer has an address other devices reach. If the computer is not signed in
to LibraOS, it asks you to sign in first and goes on once you approve in your
browser. `/remote-control off` turns remote access off, and `/remote-control
status` only shows it.

On a computer without the desktop app, or over SSH, run the same from a
terminal:

```bash
lnext remote-control          # turn it on; same as `on`
lnext remote-control off
lnext remote-control status
```

When the computer is not signed in, `lnext remote-control` prints a code and a
link: open the link in a browser on any device, check that the page shows the
code, and approve. A running LibraOS Next server connects within a few seconds.
Neither replaces a relay connected with `lnext relay connect`; they show it.
Signed out, **Settings → Phone** still shows remote access, says it needs a
LibraOS account and offers **Sign in to LibraOS**.

### See all your computers from another one

On any computer, open **Settings → Environments** and choose **Sign in to
LibraOS** under **Your computers**. Every computer where you turned on remote
access is added to the environments on that page when it is online. One that is
offline, or that waits for you to approve this device, is listed with what to
do. **Sign out** removes the computers your account added from this device;
ones you added with a code or an address stay.

On the phone, open **Settings → LibraOS account** and sign in; your computers
appear on the home screen without a code to scan. The same page turns on
notifications from your agents and can leave names out of them.

To delete your LibraOS account, open **Settings → LibraOS account → Delete
account** on the phone, or use the LibraOS Console in a browser. LibraOS mails
you a code to confirm. Every device is signed out and your computers lose remote
access; the computers and the code on them are not touched. For 30 days you can
get the account back by signing in to the Console.

Remote access has to be part of your LibraOS plan. If it is not, signing in
still works, **Settings → Phone** says remote access is not included and links
to **Plans**, and nothing about the relay is kept on the computer.

If your organization's policy does not allow connecting from other devices,
remote access cannot be turned on. A computer that already has it stays
registered but does not connect to the relay until the policy allows it again.

The **Remote access through LibraOS** switch in **Settings → Phone** turns it
off on this computer. It stays off when you sign in again, and turning it back
on needs no sign-in. Signing out of LibraOS on the computer removes it, with the
phones that got in through your account; phones paired with a code stay paired.
A computer already connected to another relay with `lnext relay connect` keeps
it: disconnect that relay first.

### Connect the computer

1. In the relay's web app, add this computer. It shows a host token once.
2. On the computer, run:

   ```bash
   lnext relay connect https://relay.example.com --token <token>
   ```

   The command checks the token with the relay and saves it. A running LibraOS
   Next server connects within a few seconds; one started later connects on its
   own. If the relay drops the connection, the server reconnects, waiting longer
   between attempts while the relay stays away.

If `relay connect` asks for this computer's id, pass the id the relay's web app
shows with `--host-id`. A relay address must use `https://`; plain `http://`
works only for a relay on the same computer.

The token and this computer's relay key are kept in its LibraOS Next data
directory, readable only by your user account. A managed policy that does not
allow remote clients turns the relay off.

A relay can also leave remote access to your admin. If none of your plans turns
it on, the relay refuses the computer and its phones: **Settings → Phone** says
**Not allowed** with **See plans** beside it, pairing links work only over the
computer's own address, and a phone paired before says to ask your admin. Once your admin turns it on, the
computer and its phones connect again on their own within a minute.

### Pair a phone through the relay

While the computer is connected, the code in **Settings → Phone** and pairing
links from `lnext pair` and **Settings → Sharing & access** also carry the relay's address and what the
phone needs to check that it is talking to this computer. A link works for one
device, once, until it expires; through the relay, that is at most 10 minutes,
even when the link itself lasts longer.

Open the link on the phone, scan its QR code, or paste the whole link into
**Add environment**, as you would on a LAN. An address and code typed by hand
carry no relay, so that phone pairs only over the address. The phone pairs over
the computer's own address when it answers and through the relay when it does
not, and keeps both. Afterwards it uses the computer's address whenever that
answers and the relay otherwise, and switches back on its own. Under
**Settings → Environments**, the computer's row says which one it is using. The
phone keeps its relay keys in the system keychain, on that phone only.

When your build of LibraOS Next has a hosted web app, a pairing link that
carries the relay opens that web app, whatever address the computer has, so any
browser can pair with it. The one-time token and the relay details stay in the
part of the link after `#`, which a browser never sends to a server.

A browser pairs the same way when you paste the link under **Settings →
Environments** in a LibraOS Next web app on another computer. A page served over `https://` cannot call a computer's plain
`http://` address, so such a browser reaches the computer through the relay.
The browser keeps its relay keys in this browser profile only, sealed with a key
that the page's scripts can use but not read; clearing the site's data forgets
them, and the browser has to pair again.

### Revoke a phone or stop using the relay

**Settings → Phone** shows the relay this computer uses, whether the server is
connected to it, and each phone paired through it with when it last connected.
**Revoke** there does what `lnext relay revoke` does. From the terminal:

```bash
lnext relay devices        # list phones paired through the relay
lnext relay revoke <id>    # delete its key here and revoke it at the relay
lnext relay status
lnext relay disconnect     # stop connecting to the relay
```

Revoking ends a connected phone's session within a few seconds, and the phone
cannot come back through the relay until it pairs again: it asks to be paired
again with a new link. The phone also holds a LibraOS Next sign-in, which still
works over the computer's own address; revoke that in **Settings → Sharing &
access** as well. Revoking that sign-in there revokes the phone's relay key too,
and revoking an unused pairing link stops it from pairing through the relay.
After `relay disconnect`, paired phones are kept, so connecting to the same
relay again lets them back in.

## Desktop-managed SSH

A new thread's **Run on** menu also has **Add SSH connection…** under **Other machines**, which
opens the same dialog.

In the desktop app, open **Settings → Environments → Add environment → SSH** and enter a host or SSH alias (e.g. `user@example.com`). LibraOS Next downloads its runtime to `~/.t3/runtime` on the Linux or Apple Silicon macOS host (from the app's own release, checked against its checksums; set `LIBRAOS_NEXT_RELEASE_BASE_URL` on your computer to use a mirror instead, and a host whose `PATH` already has a `t3` command of the app's version uses that), starts or reuses a server, and manages port forwarding automatically.

- Provider CLIs must be on a non-interactive login shell's `PATH` (check with `ssh user@example.com 'sh -lc "command -v claude codex"'`).
- For 2FA/Duo hosts on macOS/Linux, enable SSH `ControlMaster` in `~/.ssh/config` and open a terminal SSH session first.
- Revoke unused SSH sessions in **Settings → Sharing & access** or `lnext auth session revoke <id>`.
- If you open the LibraOS Next app on the host itself while a server started over SSH uses the host's default LibraOS Next home, the app stops that server and uses the home, and the SSH environment reconnects to the app's server. This interrupts work running on that server. A server from a newer LibraOS Next version is left running, and the app explains how to stop it.

## Browser on a remote environment

Browser tabs belong to the host environment so you and your agents share them from any device.

- **Streaming & local loading**: Web and mobile stream tabs from the host. In the desktop app, tabs you open for a remote environment load locally while routing `localhost` requests to the host over the **preview tunnel** (so element picker and annotations work locally).
- **Port forwarding (desktop)**: Forward any remote host port to your local `localhost` via the thread's **Servers** list or **Forwarded ports** in the command palette (`Cmd/Ctrl-click` forwards and opens in your browser).
- **Open on this device (mobile)**: Tap **Open on this device** on a streamed `localhost` tab or long-press a `localhost` link in chat for native touch scrolling.
- **Disable preview tunnel**: Turn off **Settings → Sharing & access → Preview tunnel** on the host (or via [managed policy](./managed-policy.md#other-capabilities)) to disable port forwarding and **Open on this device** (streamed tabs continue working).
- **Take control**: Click **Take control** before typing into an agent's tab, and release control when done.
- **Local servers**: LibraOS Next lists listening ports from your terminals and agents as `http://localhost:<port>` (set a script's **Preview URL** for HTTPS or subpaths). Disable discovery with `LIBRAOS_NEXT_PORT_DISCOVERY=0`.

### Browser host setup

The first server browser tab downloads ~120 MB headless Chromium (shared with [HTML renders](./html-renders.md)). On Ubuntu 23.10+ or minimal Linux containers, run the one-time setup command on the host:

```sh
sudo lnext browser setup
```

This installs an AppArmor profile for Chrome's sandbox plus missing libraries and fonts. Never run the server as root (Chrome's sandbox rejects root); if sandboxing is impossible on your host, set `LIBRAOS_NEXT_SERVER_BROWSER_SANDBOX=0` in the server environment and restart.

## Link another environment

Link two LibraOS Next machines (beta) so agents on one can launch, message, and manage threads on the other. Agents are offered these thread tools only on a machine with `"enableAgentOrchestrationTools": true` in its `userdata/settings.json`; it is off by default.

1. Enable **Settings → Labs → Linked environments** on **both** machines (or `"linkedEnvironmentsEnabled": true` in `userdata/settings.json`).
2. On the source machine, open **Settings → Environments → Linked environments → Link** (or drag from one machine's `+` to another on the Environments map, or run `lnext environment link <address> --pairing-code <code> --access <mode>`). Use **Link several…** or `--from <file>` for batch linking.
3. Links are one-way (tick **Also link … back** for two-way) and do not chain. Links expire after 30 days of inactivity and can be revoked in **Settings → Sharing & access** or **Forget**.

- **Access boundary**: Agents never get more permissions on the target than the link's access level or their own thread mode. Below Full access, linked agents can only modify threads they started and skip project setup scripts.
- **Link requests**: Agents can ask you to link an unlinked machine via an in-thread approval card.

### Read a linked machine's threads

Open a thread link on a linked machine to follow it live (read-only) in the right panel without pairing your client directly. Click **Connect to interact** to pair and take action (one-click if the link has Full access and you can manage access). Files, images, and HTML renders stay on the remote machine until you connect directly.

### Continue a thread on another machine

A thread can move to a linked machine with its conversation and its code: commits you have not pushed, uncommitted edits and new files. Choose **Continue on another machine** from the thread's menu or the command palette (the thread's long-press menu on mobile), then pick the machine. The thread has to be idle.

With those thread tools on, you can also tell the agent to move it, for example "I need to wrap up, move this to my VPS". The agent can only ask: a card in the thread lets you pick the machine and confirm, or decline. Once you accept, the agent finishes its reply, then the thread moves and picks up where it said it would. Sending a message before then cancels the move.

If you choose a machine this app is connected to and it still needs a link, you can set up that link from the move card. If the project is missing, choose **Add project and move** to clone it on the destination as part of the move.

The thread continues there in a new worktree of the project with the same repository, and the copy here becomes read-only with a way to open it there. Ignored files stay behind, and so do changes to `.env` files and `node_modules` that Git doesn’t ignore: the thread names those. A move larger than 50 MB asks you to push the branch first. A long conversation arrives with its most recent messages, and with their images and files; one too large to go is named in its message. Submodules are checked out on the other machine from their remotes according to its worktree submodule setting (a move with uncommitted submodule or parent gitlink changes is refused if that setting is **Skip**—commit the parent gitlink change or choose another submodule setting on the other machine), so commit and push any changes inside a submodule first; run `git submodule init -- <path>` there if you later run Git submodule commands in the moved worktree.

A Git checkout continues in a new worktree of the project with the same repository. After either kind of move, the copy here becomes read-only with a way to open it there.

If the thread's branch is already checked out on the other machine, that checkout is left alone and the new worktree starts without a branch, on the thread's commit. Scheduled tasks that send to the thread stay on this machine and turn off the next time they run, so create them again on the other machine. Ignored files stay behind, and so do changes to `.env` files and `node_modules` that Git doesn’t ignore: the thread names those. A move larger than 50 MB asks you to push the branch first. A long conversation arrives with its most recent messages, and with their images and files; one too large to go is named in its message. Submodules are checked out on the other machine from their remotes according to its worktree submodule setting (a move with uncommitted submodule or parent gitlink changes is refused if that setting is **Skip**—commit the parent gitlink change or choose another submodule setting on the other machine), so commit and push any changes inside a submodule first; run `git submodule init -- <path>` there if you later run Git submodule commands in the moved worktree.

If the other machine's branch is not checked out there and has commits this one lacks, the move is refused and nothing changes on either side. Outside **No project**, the thread's folder must be a Git repository with at least one commit.

Update LibraOS Next on both machines before moving a thread with Git LFS files or subagent branches. Stage any renames, copies or deletions of LFS files before moving. Commit and push new or changed LFS content first. LFS files inside a submodule cannot move.

Git LFS files arrive as pointers. To download their contents, the other machine needs Git LFS installed and a trusted LFS endpoint. If the agent cannot verify the endpoint, it will ask you to confirm it before downloading.

Let subagents finish or stop them before moving. Their threads stay on the original machine. The conversation brings their tasks and last reports, with shorter summaries for older tasks when space is limited.

If a subagent’s separate checkout has only pushed commits that the thread’s branch lacks, the report gives the remote commit. Unpushed work travels as a branch named `t3code/moved/…`. Its last commit includes any uncommitted changes. If the staged version differed, the preceding commit preserves it. These branches travel with the thread on later moves. The report lists work left behind, for example when a checkout contains unpushed LFS files or the bundle would exceed 50 MB.

If the other machine has one of these subagent branches checked out at a different commit, the move is refused. Switch that worktree to another branch before you try again.

Over a link with less than full access, the thread arrives limited the way that link's delegated work is: it runs at most in the link's mode, and its agent cannot change your other threads there or use that machine's links. Moving it from an app that is also connected to the other machine lifts this. Otherwise open the thread there and choose **Make it a normal thread**.

## Manage or revoke access

Manage pairing links and active client sessions in **Settings → Sharing & access** or via `lnext auth --help`.

<<<<<<< HEAD
- **Scoped tokens**: Pass `--scope <scope>` (repeatable) to `lnext pair`, `lnext auth pairing create`, or `lnext auth session issue` to restrict permissions (e.g. `orchestration:read`, `source-control:write`, `filesystem:read`, `filesystem:write`, `terminal:operate`). Re-pair with a fresh link to change an existing client's scopes.
=======
The page covers every environment at once. It lists each client once, with when it last connected to each environment, followed by the pairing links still open. Pick one environment at the top on web and desktop, or in the filter on mobile, to see only that one; on web and desktop this also shows what belongs to that computer, such as network access and its MCP address.

The switches below, such as **Require approval** and the managed tunnel, change every environment shown that allows it. A switch is off and says "Mixed" while environments differ; turning it on turns it on everywhere. Most phones can turn a tunnel off but not on again, so the app asks first.

Open a device to revoke it on every environment shown that lists it and that you can manage. **Sign out all other clients** signs out every client except this one, ends unused pairing links, and breaks the links other machines have to these environments. The app names any environment where a client may still have access, so you can try again there. Clients that only look alike stay separate sessions, because T3 Code can't tell whether they are the same device. If a device you revoke is also listed as a separate client, revoke that one too.

- **Scoped tokens**: Pass `--scope <scope>` (repeatable) to `t3 pair`, `t3 auth pairing create`, or `t3 auth session issue` to restrict permissions (e.g. `orchestration:read`, `source-control:write`, `filesystem:read`, `filesystem:write`, `terminal:operate`, `relay:configure`). Re-pair with a fresh link to change an existing client's scopes.
- **Deregister from T3 Connect**: Open your account menu → **T3 Connect → Deregister** (or `t3 connect unlink` / `t3 connect logout` on CLI hosts). Idle tunnels are automatically cleaned up after 5–10 minutes offline and recreated on reconnect (hosts on older versions offline for 7+ days need an update first).
>>>>>>> upstream/main
- Treat pairing URLs and codes as passwords—never paste them into logs or screenshots.

## Desktop app as a remote only

Switch off **Settings → Environments → Local environment** in the desktop app to run with no local server, WSL backend, or incoming connections while continuing to drive remote hosts (if a local background service uses the same LibraOS Next home, **Open in** still works locally).

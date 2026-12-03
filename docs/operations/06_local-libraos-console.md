# Running against a local LibraOS Console

A development run can send everything that goes to the LibraOS Console to another origin, such as a
Console running on this machine. This covers device sign-in (code and token), Gateway and Cloud Workers
keys, credits and plans, relay registration (`POST /v1/relay/hosts`), the relay's `/relay/v1`
sockets, and the app's links to Plans, Credits and API keys. Nothing then reaches
`console.libraos.com`.

| Variable                          | Read by                                   | Ignored by                                                                         |
| --------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------- |
| `LIBRAOS_DEV_CONSOLE_ORIGIN`      | the server run from source (`vp run dev`) | the packed server: npm, desktop (including `vp run dev:desktop`) and every release |
| `VITE_LIBRAOS_DEV_CONSOLE_ORIGIN` | the web app under the Vite dev server     | every built web app                                                                |

Set both to the same origin, with the same host name as the Console's `CLOUD_CONSOLE_URL`: the
server accepts a plain http sign-in page only on the override's own origin. The value must be an `https://` origin, or `http://` on `localhost`,
`127.0.0.1` or `[::1]`, with no path. Sign-in and relay host tokens are sent to this origin, so plain
http is never accepted off this machine. The server refuses to start with a wrong value and names
the variable. The web app logs the reason and keeps LibraOS's own links. When the server uses an
override, it logs `LibraOS Console: this development run uses <origin>` at startup.

The relay is the same one as in production, so pairing and end-to-end encryption do not change.

## Steps

1. **Run the Console** from a checkout of `libraos/cloud` that has the session relay (the
   `feat/console-relay` branch until it merges). Its README, section "The session relay and My
   computers", explains the relay. Use a local mail catcher such as Mailpit on `127.0.0.1:1025`: the
   relay needs device sign-in, and device sign-in needs email verification, which needs SMTP.

   ```sh
   export LIBRAOS_UPSTREAM_URL=http://127.0.0.1:8900   # required to boot; the walk-through provisions no workspace
   export LIBRAOS_ADMIN_EMAIL=admin@example.com
   export LIBRAOS_ADMIN_PASSWORD=dev-only-password
   export CLOUD_ADDR=127.0.0.1:8080
   export CLOUD_CONSOLE_URL=http://localhost:8080       # the device sign-in page the app opens
   export CLOUD_SMTP_HOST=127.0.0.1 CLOUD_SMTP_PORT=1025 CLOUD_SMTP_FROM=dev@example.com
   export CLOUD_RELAY_ENABLED=true
   export CLOUD_REMOTE_ACCESS_PLANS=free               # without billing every account is on Free
   go run .
   ```

   Without `CLOUD_DATABASE_URL`, accounts, hosts and devices are kept in memory and lost on restart.

2. **Create an account** at `http://localhost:8080/sign-up`, and open the verification link from
   the mail catcher.

3. **Run Next** against it, in this worktree:

   ```sh
   LIBRAOS_DEV_CONSOLE_ORIGIN=http://localhost:8080 \
   VITE_LIBRAOS_DEV_CONSOLE_ORIGIN=http://localhost:8080 \
   vp run dev
   ```

   You can put both variables in `.env` instead. Do not commit them.

4. **Turn on remote access** with **Settings → Relay → Turn on remote access**. The browser opens
   `http://localhost:8080/device?user_code=…`. After you approve the code, the computer registers with
   the local Console. `relay.json` in the dev state directory then names `http://localhost:8080`, and
   the relay host connects to `ws://localhost:8080/relay/v1/host`. **My computers**
   (`http://localhost:8080/computers`) lists the computer.

To go back to LibraOS's Console, unset both variables and restart. If you turned remote access on,
turn it off first: `relay.json` still names the local Console.

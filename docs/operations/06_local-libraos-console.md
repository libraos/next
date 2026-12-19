# Running against a local LibraOS Console

A development run can send everything that goes to the LibraOS Console to another origin, such as a
Console running on this machine. This covers device sign-in (code and token), Gateway keys,
credits and plans, relay registration (`POST /v1/relay/hosts`), the relay's `/relay/v1` sockets,
and the app's links to Plans, Credits and API keys.

A Console's Gateway keys are checked at its Gateway (`GET /v1/models`), and the Gateway agents and
LibraOS Engine's workers send their requests there. That is a second origin, so a development
Console needs a development Gateway too. The server refuses to start with only the Console set, so
a test key is never sent to `api.libraos.com`. To send it there on purpose, set the Gateway
variable to `https://api.libraos.com`. With both set to other origins, no request of a sign-in
reaches a `libraos.com` host. A development Console never gets Cloud Workers keys, because LibraOS's
Job API would not know them.

| Variable                          | Read by                                   | Ignored by                                                                         |
| --------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------- |
| `LIBRAOS_DEV_CONSOLE_ORIGIN`      | the server run from source (`vp run dev`) | the packed server: npm, desktop (including `vp run dev:desktop`) and every release |
| `LIBRAOS_DEV_GATEWAY_ORIGIN`      | the server run from source (`vp run dev`) | the same                                                                           |
| `VITE_LIBRAOS_DEV_CONSOLE_ORIGIN` | the web app under the Vite dev server     | every built web app                                                                |
| `VITE_LIBRAOS_DEV_GATEWAY_ORIGIN` | the web app under the Vite dev server     | every built web app                                                                |

Set each pair to the same origin. The Console's must have the same host name as the Console's
`CLOUD_CONSOLE_URL`: the server accepts a plain http sign-in page only on the override's own origin.
The web app needs the Gateway's to recognize the Gateway agents' endpoint as LibraOS's. The value must be an `https://` origin, or `http://` on `localhost`,
`127.0.0.1` or `[::1]`, with no path. Sign-in and relay host tokens are sent to this origin, so plain
http is never accepted off this machine. The server refuses to start with a wrong value and names
the variable. The web app logs the reason and keeps LibraOS's own links. When the server uses an
override, it logs `LibraOS Console: this development run uses <origin>` at startup, and
`LibraOS Gateway: this development run uses <origin>` for the Gateway. LibraOS Engine is set up
with `init --model-base <gateway>`; an Engine without that option is told to update instead.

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
   LIBRAOS_DEV_GATEWAY_ORIGIN=http://127.0.0.1:8900 \
   VITE_LIBRAOS_DEV_GATEWAY_ORIGIN=http://127.0.0.1:8900 \
   vp run dev
   ```

   The Gateway is whatever serves `/v1/models` for the Console's keys, here the
   `LIBRAOS_UPSTREAM_URL` of step 1. You can put the variables in `.env` instead. Do not commit
   them. If the Gateway does not answer, signing in still works: Settings says the Gateway did not
   answer, and the Gateway agents appear once it does.

   For an isolated sign-in test, start Next with `--home-dir` pointing at scratch state and use a
   scratch user home. Point both `AGENTD_ROOT` and `LIBRAOS_CORE_ROOT` at the same scratch Engine
   directory. Sign-in invokes `libraos-engine init`, which can update shell and agent client
   settings in the user home as well as files under the Engine root.

4. **Turn on remote access** with **Settings → Phone → Turn on remote access**. The browser opens
   `http://localhost:8080/device?user_code=…`. After you approve the code, the computer registers with
   the local Console. `relay.json` in the dev state directory then names `http://localhost:8080`, and
   the relay host connects to `ws://localhost:8080/relay/v1/host`. **My computers**
   (`http://localhost:8080/computers`) lists the computer.

To go back to LibraOS's Console, unset all four variables and restart. If you turned remote access on,
turn it off first: `relay.json` still names the local Console.

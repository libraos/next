# A development run can use a local LibraOS Console

Everything the app sends to the LibraOS Console used `https://console.libraos.com`, so the Console
relay (`383-console-relay-host.md`) could not be tried against a Console on this machine. A server
run from source now reads `LIBRAOS_DEV_CONSOLE_ORIGIN`. Device sign-in, Gateway and Cloud Workers
keys, credits, plans, relay registration and, through `relay.json`, the relay's sockets then go to
that origin. The Vite dev server's `VITE_LIBRAOS_DEV_CONSOLE_ORIGIN` does the same for the web app's
links to Plans, Credits and API keys. The packed server never reads the variable: its build defines
`__LIBRAOS_PACKED_BUILD__`. A built web app never reads its variable either, because
`import.meta.env.DEV` is false there. Releases therefore always use the constant.

The origin must be https, or http on loopback, because sign-in and relay host tokens go to it. A
wrong value stops the server with a message that names the variable. A development Console's
own http pages (the device sign-in page, credits and manage links) are accepted on that origin only.
Steps: [docs/operations/06_local-libraos-console.md](../../docs/operations/06_local-libraos-console.md).
Our code is `apps/server/src/gateway/consoleOrigin.ts` and
`apps/web/src/components/agentd/libraosConsole.ts`.

## Upstream files changed

- `apps/server/vite.config.ts`: defines `__LIBRAOS_PACKED_BUILD__` in the packed server, which then ignores the override. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/vite-env.d.ts`: the type of `VITE_LIBRAOS_DEV_CONSOLE_ORIGIN`.
- `docs/README.md`: links the new runbook.

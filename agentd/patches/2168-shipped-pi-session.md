# 2168: a chat runs the Pi the app ships when the person has none

libraos/core#2168: with no `pi` on PATH, the welcome page and the model list said Pi was ready, but every chat through Pi failed to open. The driver finds the Pi to run once per instance build (a path the person set, else `pi` on PATH, else the shipped one; see [203](203-pi-gateway.md)). [The December 20 sync](sync-2026-12-20.md) took upstream's lazy adapter, which got the raw setting instead, so a session spawned `pi`.

On the next sync, keep `config: effectiveConfig` in the lazy adapter's `create`, and every Pi spawn in the adapter behind `piCommandLine` with the environment it returns.

Upstream files changed:

- `packages/provider-pi/src/server/driver.ts`: the lazy adapter gets `effectiveConfig`, as the status check and text generation do.
- `packages/provider-pi/src/server/adapter.ts`: a session starts with the environment `piCommandLine` returns, which the sync had dropped (Electron runs the script as Node only with it). The short-lived session copy behind prompt suggestions and background compaction, new in that sync, also goes through `piCommandLine`.
- `packages/provider-pi/src/server/driver.test.ts`: opening a session runs the same Pi as the status check, for the shipped Pi, a path the person set and a `pi` on PATH.
- `packages/provider-pi/src/server/adapter.test.ts`: the prompt suggestion case runs on a script, so the session copy is covered.
- `packages/provider-pi/src/server/fakePi.testkit.ts`: the fake adapter takes a binary path.

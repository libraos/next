# 203 — Pi through a connected gateway, shipped with the app

AgentD Next works with only a connected model gateway and Pi, with no Claude Code or Codex installed.

- Every connected OpenAI-format gateway gets a Pi instance beside its Codex and opencode instances: "Pi · LibraOS Gateway" (`libraosPi`) and `gw-<id>-pi` for a custom gateway. Its environment holds the gateway key as a sensitive variable (`LIBRAOS_API_KEY` or `CUSTOM_GATEWAY_API_KEY`) and `PI_CODING_AGENT_DIR=<stateDir>/pi-gateway/<instanceId>`. That directory holds a `models.json` with the gateway as the only provider (`api: openai-completions`, `baseUrl` ending `/v1`, `apiKey: "$<VAR>"`, the key's models) and a `settings.json` whose default model is the gateway's. Connect or add writes it before the instance exists; a model refresh or hidden-model change rewrites it (atomically); disconnect or remove deletes it. `~/.pi` and the user's own `pi` instance are never written.
- The app ships `@earendil-works/pi-coding-agent` 1.6.0. A Pi instance with no binary path set runs `pi` from PATH when there is one, else the shipped CLI script on the server's own runtime (Node, or Electron with `ELECTRON_RUN_AS_NODE=1`). In the desktop app that script stays inside `app.asar` (`server.asar` on Windows): Electron run as Node reads it there, Pi's bundle is self-contained, and electron-builder's smart unpack already puts its native and wasm files beside the archive, so nothing more is unpacked. The packager's bundle self-check runs the shipped Pi's `--version` on every platform's build.
- First run: connecting a gateway when no default model is chosen yet and no `claude`, `codex` or `opencode` is on PATH makes its Pi instance the default (`model: "default"`, Pi's default, which is the gateway's). Removing that gateway clears a default that still points at its Pi instance.
- Gateways connected before this (LibraOS Gateway, OpenAI-format custom gateways) get their Pi instance and directory at server start, once per state directory (`pi-gateway/.backfilled-libraos`, `.backfilled-custom`). A gateway whose Pi instance exists (even turned off) or whose Pi directory is left from a removed instance gets none: only disconnecting or removing the gateway deletes that directory.
- An Anthropic-format custom gateway gets no Pi instance yet (Pi's `anthropic-messages` API is untested there).

Ours: `apps/server/src/gateway/gatewaySetup.ts`, `piGatewayAgent.ts` (new), `LibraosGateway.ts`, `CustomGateway.ts` and their tests; `packages/contracts/src/libraosGateway.ts`, `customGateway.ts` (+ new test); `apps/web/src/components/onboarding/CustomGatewayForm.tsx`, `CustomGatewayList.tsx`; `packages/provider-pi/src/server/binary.ts` and its test (new files in an upstream package).

## Upstream files changed

- `AGENTS.md` — The fork rule allows a default agent; the other providers stay equal in features. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/package.json` — Depends on `@earendil-works/pi-coding-agent` 1.6.0, so the server build and the desktop stage carry it. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/provider-pi/package.json` — The same pinned dependency, so the unbundled dev server finds the shipped Pi. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/provider-pi/src/server/driver.ts` — Resolves the binary once per instance build (`resolvePiBinaryPath`) and passes it to the adapter, status probe and text generation. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/provider-pi/src/server/adapter.ts` — Spawns through `piCommandLine`, so a script binary runs on the server's runtime. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/provider-pi/src/server/status.ts` — The same for the RPC probe, `--version` and `auth check`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/provider-pi/src/server/textGeneration.ts` — The same for text generation. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ModelPickerContent.tsx` — A gateway's instances show in the picker whatever agent discovery offers (Pi is not one of the three default drivers). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/ProviderSettingsPanel.tsx` — The same for Settings → Providers. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `scripts/build-desktop-artifact.ts` — The packaged bundle self-check also runs the shipped Pi's `--version`, since the server spawns it rather than imports it. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `scripts/build-desktop-artifact.test.ts` — Packaged app fixtures carry a Pi stub; an app whose Pi cannot start is rejected. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `scripts/lib/cli-external-packages.ts` — A list of packages the server spawns and never imports, staged into the packaged app beside the import externals. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `scripts/lib/cli-external-packages.test.ts` — Pi is staged; `effect` is not. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `pnpm-workspace.yaml` — `allowBuilds: false` for Pi's `@google/genai` (no-op preinstall) and `protobufjs` (version-check postinstall). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `pnpm-lock.yaml` — The new dependency. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `third-party-licenses.config.json` — MIT notices for Pi's packages and two of its dependencies, which ship no license file. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `knip.jsonc` — The Pi dependency is spawned, not imported, in `apps/server` and `packages/provider-pi`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/welcome-page.md` — Connecting a gateway adds a Pi agent that needs nothing installed, and when it becomes the default.
- `docs/user/faq.md` — With no harness installed, the app runs its shipped Pi through a connected gateway.

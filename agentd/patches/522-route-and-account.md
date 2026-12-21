# Cloud features ask for a LibraOS account; the account is more than models (#522)

Part 1, first half (a cloud task's **Model access** starts on the session's model entry): `522-cloud-task-follows-model-entry.md`.

Part 1, second half: a session on a custom gateway from **Settings → Providers** starts its cloud task on **Your gateway**. The server finds the gateway, refuses it before anything is sent when Engine couldn't take it (not https, a port other than 443, a user, password or query in the URL, a private or single-label host, no key saved, or gone from Providers), and passes `handoff offer --cloud --model-access byok --model-endpoint URL --model-format F --model-key-file PATH`. The URL is the gateway's own: OpenAI's or both formats under `/v1`, Anthropic's at the root, as for local workers. PATH is the gateway key's own secret-store file (mode 600), not a temp file, because Engine re-reads it on a watchdog retry, on resupply after a Job API restart and on a budget raise (approval apr-c63c102c0c); the key is never an argument and the ledger holds only the path. An Engine without `--model-endpoint` (before v0.1.36) gets "needs LibraOS Engine v0.1.36 or later" instead of a CLI error, and Engine's own refusals (a name that resolves to a private address or to nothing, a bad key file) read as the gateway's problem, not a provider sign-in. The submission fingerprint adds the gateway only for such a task, so earlier fingerprints are unchanged.

Signed out of LibraOS (the Gateway status was read and is not connected), Cloud Workers setup, **Run on** in Hand to a worker, Workspaces without a gateway key, **Settings → Phone** and **Your computers** stay where they are and show one notice, `LibraosAccountNeeded`: it needs a LibraOS account and why, your own agents work without one, and **Sign in to LibraOS** with its progress in place. Each keeps its way without the account: a pasted Cloud Workers key, another gateway's key for workspaces, `lnext relay connect` for a relay. Workspaces opened with another gateway's key never ask. The Phone code says why no code was made (too many in a short time, not allowed, lost connection) instead of the raw error, and with remote access on but no LibraOS route on a code it says so instead of asking to turn remote access on.

The Welcome row and the account card describe the account: cloud workers while this computer is off, all your computers and your phone, models with no agent to install. A key the Gateway rejects reads as the Gateway's models being unavailable, in a warning, with the account still signed in.

Scheduled and triggered runs: they start on this computer's server, so the honest note says they start only while it is on, and that work handed to Cloud Workers runs on the LibraOS account and goes on while it is off. It sits on the Workflows definitions screen, where schedules and webhooks are written; upstream's scheduled tasks are off in our product profile, and Engine's schedules have no screen in the app.

The billing line (#463): `ModelBillingLine.browser.test.tsx` renders the picker's line from the auth the provider reports, which for Claude Code comes from the probe run with the session's own environment (a host Gateway key dropped) and for Codex from `account/read`. No per-agent switch.

Ours (no upstream counterpart):

- `packages/contracts/src/customGateway.ts` (+ test) — `customGatewayCloudProblem` (what Engine refuses before the job) and `customGatewayCloudEndpoint`.
- `packages/contracts/src/agentd.ts` — `cloud.gateway` on a cloud task's input.
- `apps/server/src/agentd/agentdCommands.ts` — the `--model-endpoint` flags in place of the key-file flags.
- `apps/server/src/agentd/agentdCloud.ts`, `AgentdBridge.ts` (+ test) — the endpoint feature check, the newer-Engine message and the gateway's refusals.
- `apps/server/src/agentd/agentdCloudSubmissions.ts` — the gateway in the fingerprint. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/agentd/workerGatewaySetting.ts` (+ test) — `cloudGatewayReader`: the gateway's endpoint and key file, or why a cloud task can't use it.
- `apps/server/src/agentd/cloudFailure.ts` (+ test) — Engine's endpoint refusals in plain words.
- `apps/web/src/components/agentd/startTask.logic.ts` (+ test), `StartTaskCloud.tsx`, `taskPlan.tsx` (+ `StartTaskDialog.browser.test.tsx`) — **Your gateway** in Model access, its refusals, and the Start problem.

- `apps/web/src/components/agentd/LibraosSignIn.tsx` — `useLibraosSignedOut` and the shared `LibraosAccountNeeded` notice with its sign-in.
- `apps/web/src/components/agentd/CloudWorkersSetup.tsx` — the notice above the pasted-key form when signed out.
- `apps/web/src/components/agentd/StartTaskCloud.tsx` — the notice under **Run on** when Cloud Workers are offered but not set up and signed out.
- `apps/web/src/components/agentd/AgentdPageWorkspaces.tsx` — the notice with no gateway key and signed out, instead of a read error.
- `apps/web/src/components/agentd/RelaySettings.tsx` — the notice in place of Turn on remote access when signed out; tells the code whether remote access is on.
- `apps/web/src/components/agentd/relay/PhonePairingCode.tsx`, `relay/phonePairing.ts` — why no code was made, and the missing LibraOS route with remote access on.
- `apps/web/src/components/agentd/account/AccountComputers.tsx` — the signed-out view uses the notice.
- `apps/web/src/components/agentd/WelcomeLibraosRow.tsx`, `LibraosAccountCard.tsx` — the account copy; a rejected key marks the Gateway route only.
- `apps/web/src/components/agentd/ScheduledRunsNote.tsx` — where scheduled and triggered runs happen.
- Browser tests: `ModelBillingLine`, `CloudWorkersChecklist`, `AgentdPageWorkspaces`, `RelaySettings`, `relay/PhonePairingCode`, `WelcomeLibraosRow`, `LibraosAccountCard`.

Upstream files changed:

- `apps/server/src/ws.ts` — `agentdStartTask` resolves the task's custom gateway and hands its endpoint to the bridge. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/workflows/WorkflowDefinitionEditor.tsx` — shows `ScheduledRunsNote` under the files' heading. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json` — 18 new strings (`vp run i18n:generate`), translated in every locale; six replaced ones dropped. Part 1: 11 more for **Your gateway**, translated in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/welcome-page.md` — the LibraOS row describes the account; a rejected key affects only the Gateway's models.
- `docs/user/remote-access.md` — Phone page when signed out and when no code can be made. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/workers.md` — Cloud Workers and workspaces ask for the account when signed out; a custom gateway's session starts its cloud task on **Your gateway**.
- `docs/user/workflows.md` — triggered runs start only while this computer is on. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Surfaces:

- Web: done.
- Desktop: the same web UI; **Sign in to LibraOS** opens the system browser as everywhere else. Done.
- `apps/mobile`: not changed. Its home screen already offers **Sign in to LibraOS** for the computer list with no computers (#501); Cloud Workers, workspaces' Open and remote access are set up on the computer, and the phone's workspaces list (#512) shows only what a computer already has. It has no workflow definitions screen.
- `apps/mobile-nitro`: not changed; it does not ship (see `agentd/UPSTREAM.md`).

Providers: the account notice is about LibraOS features, not an agent's, so it is the same for every provider. **Your gateway** is the same for Claude Code, Codex, opencode and Pi gateway entries; the job's tool follows the gateway's format (Codex for OpenAI's, Claude Code otherwise), as Engine runs it. The billing line reads each provider's reported auth; the test covers Claude Code and Codex, the two #463 is about. opencode and Pi show the same line from their own reported auth and are unchanged.

Not done:

- Part 1: an own-key entry whose agent has its own endpoint (not a custom gateway) still starts on **Your API key** with key files only; a name that resolves to a private address is caught by Engine, not before sending; mobile has no cloud task form.
- Checking the billing line against a running Claude Code and Codex session in a real client; the test drives the line from the auth each provider reports.

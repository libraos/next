# Cloud features ask for a LibraOS account; the account is more than models (#522, parts 2–5)

Part 1 (a cloud task carries the picked model entry's route) waits for libraos/core#1966 and is not here.

Signed out of LibraOS (the Gateway status was read and is not connected), Cloud Workers setup, **Run on** in Hand to a worker, Workspaces without a gateway key, **Settings → Phone** and **Your computers** stay where they are and show one notice, `LibraosAccountNeeded`: it needs a LibraOS account and why, your own agents work without one, and **Sign in to LibraOS** with its progress in place. Each keeps its way without the account: a pasted Cloud Workers key, another gateway's key for workspaces, `lnext relay connect` for a relay. Workspaces opened with another gateway's key never ask. The Phone code says why no code was made (too many in a short time, not allowed, lost connection) instead of the raw error, and with remote access on but no LibraOS route on a code it says so instead of asking to turn remote access on.

The Welcome row and the account card describe the account: cloud workers while this computer is off, all your computers and your phone, models with no agent to install. A key the Gateway rejects reads as the Gateway's models being unavailable, in a warning, with the account still signed in.

Scheduled and triggered runs: they start on this computer's server, so the honest note says they start only while it is on, and that work handed to Cloud Workers runs on the LibraOS account and goes on while it is off. It sits on the Workflows definitions screen, where schedules and webhooks are written; upstream's scheduled tasks are off in our product profile, and Engine's schedules have no screen in the app.

The billing line (#463): `ModelBillingLine.browser.test.tsx` renders the picker's line from the auth the provider reports, which for Claude Code comes from the probe run with the session's own environment (a host Gateway key dropped) and for Codex from `account/read`. No per-agent switch.

Ours (no upstream counterpart):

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

- `apps/web/src/components/workflows/WorkflowDefinitionEditor.tsx` — shows `ScheduledRunsNote` under the files' heading.
- `apps/web/src/i18n/translations/*.json` — 18 new strings (`vp run i18n:generate`), translated in every locale; six replaced ones dropped.
- `docs/user/welcome-page.md` — the LibraOS row describes the account; a rejected key affects only the Gateway's models.
- `docs/user/remote-access.md` — Phone page when signed out and when no code can be made.
- `docs/user/workers.md` — Cloud Workers and workspaces ask for the account when signed out.
- `docs/user/workflows.md` — triggered runs start only while this computer is on.

Surfaces:

- Web: done.
- Desktop: the same web UI; **Sign in to LibraOS** opens the system browser as everywhere else. Done.
- `apps/mobile`: not changed. Its home screen already offers **Sign in to LibraOS** for the computer list with no computers (#501); Cloud Workers, workspaces' Open and remote access are set up on the computer, and the phone's workspaces list (#512) shows only what a computer already has. It has no workflow definitions screen.
- `apps/mobile-nitro`: not changed; it does not ship (see `agentd/UPSTREAM.md`).

Providers: the account notice is about LibraOS features, not an agent's, so it is the same for every provider. The billing line reads each provider's reported auth; the test covers Claude Code and Codex, the two #463 is about. opencode and Pi show the same line from their own reported auth and are unchanged.

Not done:

- Part 1, waiting on libraos/core#1966.
- Checking the billing line against a running Claude Code and Codex session in a real client; the test drives the line from the auth each provider reports.

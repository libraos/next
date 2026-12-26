# 568 — A team member's LibraOS sign-in shows their share, not the team's money

A member of a LibraOS team can now sign this app in with their own key. The Console answers that key's `GET /v1/credits` with `member: true`, the team's owner as `admin`, the plan's name with the member's own limit (`member_limit`: limit and use as shares, and when it resets) and the route block, and no amount, price or purchase page. The app used to drop that answer as malformed. Now the LibraOS card, the Gateway panel, the welcome row and the Usage row say **Paid by your team (owner: …)**, the plan and the member's limit, and never a dollar amount. Buy credits, Plans, See plans, the overage switch, Manage billing and the palette's purchase actions are gone for a member. A Gateway turn refused at the member's limit (429 `member_limit`) gets its own card telling them the team's owner can raise it, with no Buy credits. A member who hits the team's credits or plan limit is told to ask the owner, not to buy. A purchase refused with 403 `owner_only` shows the Console's own sentence. Where the route block's reason is `member_limit`, the Start dialog says the member's limit is reached and whom to ask, with no allowance prompt. The owner's answer reads exactly as before.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosGateway.ts` (+ test) — `LibraosGatewayCredits` is now owner | member; `libraosOwnerCredits` / `libraosMemberCredits` pick one. `libraosCreditsRefusal` adds `member-limit`, matched by the type or the Console's "Your limit on your team's plan" (the owner's own limit says "Your own limit…" and stays a plan limit).
- `apps/server/src/gateway/gatewayCredits.ts` (+ test) — Reads the member answer and its `member_limit`. A member's route block never carries money pages. A member's `/v1/plans` reads as nothing on offer. A checkout's 403 `owner_only` gives the Console's message as is.
- `apps/server/src/gateway/deviceSignIn.ts` — `cloudSaid`, the Console's first line, split out of `cloudRefusal`.
- `apps/web/src/components/agentd/useLibraosMemberLines.ts` — The member's lines: who pays, the plan, their limit and use with the reset day (in UTC, as the Console shows it).
- `apps/web/src/components/agentd/libraosAccount.logic.ts` (+ test) — Balance kind `member`; `libraosTeamOwner`, `libraosMemberLimitReached`.
- `apps/web/src/components/agentd/LibraosAccountCard.tsx` (+ browser test), `LibraosCredits.tsx` (+ browser test), `LibraosPlans.tsx` (+ browser test), `WelcomeLibraosRow.tsx` — The member view; no Buy credits, Plans or billing links.
- `apps/web/src/components/agentd/LibraosCreditsThreadError.tsx` (+ browser test) — The member-limit card and the member's out-of-credits and plan-limit wording, with no purchase buttons.
- `apps/web/src/components/agentd/taskPlan.tsx` (+ `StartTaskDialog.browser.test.tsx`) — The member's note in place of the allowance prompt, for automatic and explicit cloud.
- `apps/web/src/components/agentd/cloudRouting.logic.ts` (+ test) — `member_limit` in the same words as the card. A member is never told Cloud Workers are paid from their credits.
- `apps/web/src/components/agentd/libraosCredits.logic.ts` — Takes the owner's answer.

Upstream files changed:

- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts` — A 429 whose text is the Gateway's member limit keeps the Gateway's words instead of Claude's fixed rate-limit text. Paths moved to `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts` in [the December 20 sync](sync-2026-12-20.md).
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.test.ts` — That case. The paths were removed in [the December 20 sync](sync-2026-12-20.md).
- `apps/web/src/components/CommandPalette.tsx` — "Buy LibraOS credits" and "See LibraOS plans" are not offered to a team member. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/CommandPalette.composition.browser.test.tsx` — Stubs the LibraOS balance read, which its mocked environments cannot serve. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json` — The new strings, translated in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/welcome-page.md` — What a team member sees and whom they ask.

Each Gateway agent's member-limit refusal:

- Claude Code: the CLI ends with `API Error: 429 <the Gateway's message>`; the adapter now keeps that text, so the card matches on its words. The CLI retries a 429 before it gives up, so the card shows after those retries.
- Codex: `unexpected status 429 …: <body>` keeps the type.
- Pi: `429: {"type":"member_limit",…}` keeps the type.
- opencode: retries a 429 itself, as it does the plan limit, so its turn may not end on this refusal. When it does, its message matches.

Retry stays on the card when the run can be resumed: once the owner raises the limit, it goes on. Mobile shows no credits or plans yet, so nothing changes there.

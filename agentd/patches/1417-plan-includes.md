# 1417 — Plan cards list what each plan includes (libraos/core#1417)

Console's `GET /v1/plans` sends `includes`, the lines its own Plans page lists for each plan
(libraos/cloud#650), and shortens `summary` to one sentence. Each plan card shows name and price,
the summary as one muted line, then `includes` as a compact bulleted list, then its badge or
Subscribe. A Console that sends no `includes` (or none that read as text) shows the summary alone,
as before. Cards in a row stay equal height and long lines wrap inside the card.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosGateway.ts` — Optional `includes` on a plan.
- `apps/server/src/gateway/gatewayCredits.ts` (+ `LibraosGateway.test.ts`) — Passes `includes` through, keeping only non-empty strings; left out when none remain.
- `apps/web/src/components/agentd/LibraosPlans.tsx` (+ browser test) — The bulleted list under the summary; cards wrap long words.

Upstream files changed: none. No new app strings (the lines are Console's English, as the summary
is). Mobile shows no plans yet, as with #328.

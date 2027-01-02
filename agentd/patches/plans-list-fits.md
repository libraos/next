# The Plans list fits its place

The Settings and See plans popups list the plans in one column, at most 70% of the window high: the
cards scroll between the heading and Manage plan. Elsewhere cards are at least 14rem wide, by the
room around them. A card shows two rows of the summary and 4 of its lines, the rest behind Show N
more. Two optional fields of Console's `GET /v1/plans` are shown when sent: a plan's `lead`
(our `includesLead`) above its lines and the answer's `note` under the cards. A plan sent with
`per_seat: true` (our `perSeat`) reads "per seat per month" or "per seat per year"; that price moves to
its own row where the plan's name leaves it too little room.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosGateway.ts`: optional `includesLead` and `perSeat` on a plan and `note` on the plans.
- `apps/server/src/gateway/gatewayCredits.ts` (+ test): reads them; a lead or note that is not text, or a `per_seat` that is not `true`, is absent.
- `apps/web/src/components/agentd/LibraosPlans.tsx` (+ browser test): the layout above, and `LibraosPlansPopup`, the popup both openers share.
- `apps/web/src/components/agentd/LibraosAccountCard.tsx`: opens `LibraosPlansPopup`.

Upstream files changed: none. New web catalog entries: the two per-seat prices. "Show N more", "Show more"
and "Show less" were already translated in every language. Only web and desktop show the plans; neither mobile client does.
The New team dialog's price is the flat `team` plan's, never a per-seat one's, so it stays as it was.

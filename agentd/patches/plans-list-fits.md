# The Plans list fits its place

The Settings and See plans popups list the plans in one column, at most 70% of the window high: the
cards scroll between the heading and Manage plan. Elsewhere cards are at least 14rem wide, by the
room around them. A card shows two rows of the summary and 4 of its lines, the rest behind Show N
more. Two optional fields of Console's `GET /v1/plans` are shown when sent: a plan's `lead`
(our `includesLead`) above its lines and the answer's `note` under the cards.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosGateway.ts`: optional `includesLead` on a plan and `note` on the plans.
- `apps/server/src/gateway/gatewayCredits.ts` (+ test): reads both; anything but text is absent.
- `apps/web/src/components/agentd/LibraosPlans.tsx` (+ browser test): the layout above, and `LibraosPlansPopup`, the popup both openers share.
- `apps/web/src/components/agentd/LibraosAccountCard.tsx`: opens `LibraosPlansPopup`.

Upstream files changed: none. No new catalog entries: "Show N more", "Show more" and "Show less" were already
translated in every language. Only web and desktop show the plans; neither mobile client does.

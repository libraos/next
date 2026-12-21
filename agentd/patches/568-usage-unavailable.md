# 568 — Say when a connected agent reports no usage limits

The Limits view already shows each supported agent's windows, remaining percentage and reset time, under its own heading apart from LibraOS. A signed-in agent that reports no limits (Pi, opencode without Go, an API-key Claude) was left out silently; now it gets one line saying its limits are unavailable, and nothing is estimated for it.

- `packages/shared/src/usageLimits.ts` — `providersWithoutUsageData`: signed-in, enabled agents with no usage report and no usage hub covering them.
- `packages/shared/src/usageLimitsCopy.ts` — `collectUnavailableUsageNotes`, the translated line for each such agent.
- `packages/shared/src/usageLimits.test.ts` — Which agents get the line and which do not.
- `apps/web/src/components/usage/UsageLimitsPooled.tsx` — Show the lines under the limits, in place of the "no provider reports limits" text.
- `apps/mobile/src/features/usage/UsageLimitsPooled.tsx` — The same on mobile.
- `apps/mobile-nitro/src/features/usage/UsageLimits.tsx` — The same on the Nitro client.
- `apps/{web,mobile}/src/i18n/translations/*.json` — The new line in every locale.

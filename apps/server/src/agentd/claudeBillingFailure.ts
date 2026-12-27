import {
  LIBRAOS_CLOUD_ORIGIN,
  LIBRAOS_GATEWAY_INSTANCE_IDS,
  libraosGatewayOrigin,
  libraosCreditsRefusal,
} from "@t3tools/contracts/libraosGateway";

import { consoleCreditsUrl } from "../gateway/consoleOrigin.ts";

const SWITCH_TO_LOGIN =
  "pick Claude Code (your own Claude login) instead of Claude Code · LibraOS in the model picker";
// Only the team's owner buys a team's credits; the Gateway words a member's refusal so.
const TEAM_CREDITS = /team['’]s LibraOS credits/i;

/**
 * What a Claude turn the API refused for billing (`billing_error`) tells the person: which account
 * ran out, since Claude Code says only "Credit balance is too low" whoever it bills.
 */
export function claudeBillingFailureMessage(input: {
  /** The `ANTHROPIC_BASE_URL` the session sent to. */
  readonly baseUrl: string | undefined;
  /** The session sent `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN`, not a Claude login. */
  readonly apiKeySet: boolean;
  /** Claude Code's text for the refusal. */
  readonly cliText: string;
}): string {
  const cliText = input.cliText.trim().split(/\r?\n/)[0] ?? "";
  const endpoint = URL.parse(input.baseUrl?.trim() ?? "");
  if (endpoint?.origin === libraosGatewayOrigin()) {
    // The Gateway's own refusals keep wording the Buy credits card matches.
    const refusal = libraosCreditsRefusal(LIBRAOS_GATEWAY_INSTANCE_IDS.claude, cliText);
    if (refusal === "out-of-credits") {
      return TEAM_CREDITS.test(cliText)
        ? `Your team's LibraOS credits have run out. Ask the team's owner to add credits, or ${SWITCH_TO_LOGIN}.`
        : `Your LibraOS credits have run out. Buy credits at ${consoleCreditsUrl(LIBRAOS_CLOUD_ORIGIN)}, or ${SWITCH_TO_LOGIN}.`;
    }
    if (refusal !== null) return `${cliText} You can also ${SWITCH_TO_LOGIN}.`;
    // The Gateway refuses a person's own account only as above (402 insufficient_credits, or its
    // plan and member limits), so any other credit refusal is its model provider's account.
    return `LibraOS Gateway's model provider refused the request for billing ("${cliText}"). This is not your LibraOS balance or your Claude plan, and signing in again will not help. Try again later, or ${SWITCH_TO_LOGIN}.`;
  }
  if (endpoint !== null && endpoint.hostname !== "" && endpoint.hostname !== "api.anthropic.com") {
    return `${endpoint.host} refused the request for billing ("${cliText}"). Top up the account of the key this agent sends there; it is not your Claude plan.`;
  }
  if (input.apiKeySet) {
    return `The Anthropic API account of ANTHROPIC_API_KEY refused the request for billing ("${cliText}"). Add credit in the Anthropic Console, or remove the key so Claude Code uses your Claude login.`;
  }
  return `Your Claude account refused the request for billing ("${cliText}"). Check your plan or extra usage in Claude's billing settings.`;
}

import type { McpSignInProgress } from "@t3tools/contracts/provider";
import { msg } from "gt-i18n";

export const mcpSignInCopy = {
  instructions: msg(
    "After you approve, copy the address from the page your browser opens. It starts with http://127.0.0.1. Paste it below.",
  ),
  callbackLabel: msg("Address after approval"),
  authorizationAddress: msg(
    "Approve on the sign-in page first. Then paste the address it sends you to, starting with http://127.0.0.1.",
  ),
  waiting: msg("Waiting for approval in your browser…"),
  finishing: msg("Finishing sign-in…"),
  continuing: msg("Your sign-in attempt stays active after you close this."),
  declined: msg("Sign-in was declined."),
  expired: msg("Sign-in expired."),
  failed: msg("Sign-in failed."),
};

export function mcpSignInFailure(progress: McpSignInProgress) {
  if (progress.state === "declined") return mcpSignInCopy.declined;
  if (progress.state === "expired") return mcpSignInCopy.expired;
  return mcpSignInCopy.failed;
}

export function isMcpAuthorizationAddress(pasted: string, authorizationUrl: string): boolean {
  const text = pasted.trim();
  if (text === "" || !URL.canParse(authorizationUrl)) return false;
  const page = new URL(authorizationUrl);
  const candidate = /^https?:\/\//i.test(text) ? text : `${page.protocol}//${text}`;
  if (!URL.canParse(candidate)) return false;
  const address = new URL(candidate);
  return address.origin === page.origin && address.pathname === page.pathname;
}

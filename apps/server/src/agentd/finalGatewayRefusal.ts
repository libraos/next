import {
  isGatewayInstanceId,
  libraosAgentNotAllowedMessage,
  libraosModelUseOnGatewayMessage,
} from "@t3tools/contracts";

// Codex words an HTTP failure as "unexpected status 403 Forbidden: …".
const AUTH_STATUS = /\bstatus (?:401|403)\b/;

/**
 * A refusal no retry lifts: a gateway's 401 or 403 (the LibraOS Gateway's or a Custom endpoint's,
 * whose key is fixed for the session), or LibraOS's own final refusals from any agent. An agent's
 * own sign-in is left to retry, since its CLI may refresh the token in between.
 */
export function isFinalGatewayRefusal(
  instanceId: string,
  httpStatus: number | null | undefined,
  message: string,
): boolean {
  if (
    libraosModelUseOnGatewayMessage(message) !== null ||
    libraosAgentNotAllowedMessage(instanceId, message) !== null
  )
    return true;
  if (!isGatewayInstanceId(instanceId)) return false;
  return httpStatus === 401 || httpStatus === 403 || AUTH_STATUS.test(message);
}

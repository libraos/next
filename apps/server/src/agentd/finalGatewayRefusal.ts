import { isGatewayInstanceId, usageHeldMessage } from "@t3tools/contracts/customGateway";
import {
  libraosAgentNotAllowedMessage,
  libraosModelUseOnGatewayMessage,
} from "@t3tools/contracts/libraosGateway";

// Codex words an HTTP failure as "unexpected status 403 Forbidden: …".
const AUTH_STATUS = /\bstatus (?:401|403)\b/;

/**
 * A refusal no retry lifts: a gateway's 401 or 403 (the LibraOS Gateway's or a Custom endpoint's,
 * whose key is fixed for the session), LibraOS's own final refusals from any agent, or a company
 * gateway's hold at the plan's limit. An agent's own sign-in is left to retry, since its CLI may
 * refresh the token in between.
 */
export function isFinalGatewayRefusal(
  instanceId: string,
  httpStatus: number | null | undefined,
  message: string,
): boolean {
  if (
    libraosModelUseOnGatewayMessage(message) !== null ||
    libraosAgentNotAllowedMessage(instanceId, message) !== null ||
    usageHeldMessage(instanceId, message) !== null
  )
    return true;
  if (!isGatewayInstanceId(instanceId)) return false;
  return httpStatus === 401 || httpStatus === 403 || AUTH_STATUS.test(message);
}

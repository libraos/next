import { USAGE_HELD_CODE, usageHeldMessage } from "@t3tools/contracts/customGateway";
import {
  AGENT_NOT_ALLOWED_CODE,
  libraosAgentNotAllowedMessage,
  libraosModelUseOnGatewayMessage,
  libraosPlanLimitUntil,
  MODEL_USE_ON_GATEWAY_CODE,
} from "@t3tools/contracts/libraosGateway";
import type {
  OrchestrationV2ProviderFailure,
  OrchestrationV2ProviderSession,
} from "@t3tools/contracts/orchestrationV2";

/**
 * LibraOS's final refusals of a turn, as words and a code: an Enterprise plan's model from the
 * wrong LibraOS agent (`agent_not_allowed`), or any agent's call with a LibraOS key whose team's
 * model use is on its company gateway (`model_use_on_gateway`). Null for any other error.
 */
function finalRefusal(
  instanceId: string,
  error: string | null | undefined,
): { readonly message: string; readonly code: string } | null {
  const notAllowed = libraosAgentNotAllowedMessage(instanceId, error);
  if (notAllowed !== null) return { message: notAllowed, code: AGENT_NOT_ALLOWED_CODE };
  const onGateway = libraosModelUseOnGatewayMessage(error);
  return onGateway === null ? null : { message: onGateway, code: MODEL_USE_ON_GATEWAY_CODE };
}

/**
 * A turn LibraOS refused for good: Console's message (and, for `agent_not_allowed`, what to do),
 * as a refusal no retry or reset lifts (never a usage limit, credits or a key problem). A company
 * gateway's hold at the plan's limit is a usage limit, with the gateway's message and the reset it
 * names. Any other failure comes back as it is.
 */
export function withAgentNotAllowedFailure(
  instanceId: string,
  failure: OrchestrationV2ProviderFailure,
): OrchestrationV2ProviderFailure {
  const held = usageHeldMessage(instanceId, failure.message);
  if (held !== null)
    return {
      ...failure,
      class: "usage_limit",
      message: held,
      code: USAGE_HELD_CODE,
      resetAt: libraosPlanLimitUntil(held) ?? failure.resetAt ?? null,
    };
  const refusal = finalRefusal(instanceId, failure.message);
  if (refusal === null) return failure;
  return {
    ...failure,
    class: "permission_error",
    message: refusal.message,
    code: refusal.code,
    retryable: false,
    resetAt: null,
  };
}

/**
 * The same refusal kept as the session's last error, worded as the failed turn is: the thread's
 * summary takes the session's text over a turn whose text differs, which would drop the code and
 * what to do. Any other session comes back as it is.
 */
export function withAgentNotAllowedSession<
  Session extends Pick<OrchestrationV2ProviderSession, "providerInstanceId" | "lastError">,
>(session: Session): Session {
  const { providerInstanceId } = session;
  const lastError =
    usageHeldMessage(providerInstanceId, session.lastError) ??
    finalRefusal(providerInstanceId, session.lastError)?.message ??
    null;
  return lastError === null || lastError === session.lastError
    ? session
    : { ...session, lastError };
}

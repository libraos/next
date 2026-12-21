import {
  libraosAgentNotAllowedMessage,
  libraosModelUseOnGatewayMessage,
  type OrchestrationV2ProviderFailure,
  type OrchestrationV2ProviderSession,
} from "@t3tools/contracts";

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
  if (notAllowed !== null) return { message: notAllowed, code: "agent_not_allowed" };
  const onGateway = libraosModelUseOnGatewayMessage(error);
  return onGateway === null ? null : { message: onGateway, code: "model_use_on_gateway" };
}

/**
 * A turn LibraOS refused for good: Console's message (and, for `agent_not_allowed`, what to do),
 * as a refusal no retry or reset lifts (never a usage limit, credits or a key problem). Any other
 * failure comes back as it is.
 */
export function withAgentNotAllowedFailure(
  instanceId: string,
  failure: OrchestrationV2ProviderFailure,
): OrchestrationV2ProviderFailure {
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
  const lastError = finalRefusal(session.providerInstanceId, session.lastError)?.message ?? null;
  return lastError === null || lastError === session.lastError
    ? session
    : { ...session, lastError };
}

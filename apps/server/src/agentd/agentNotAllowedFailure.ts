import {
  libraosAgentNotAllowedMessage,
  type OrchestrationV2ProviderFailure,
  type OrchestrationV2ProviderSession,
} from "@t3tools/contracts";

/**
 * A LibraOS Gateway agent's turn the Enterprise plan refused for its model's family: Console's
 * message and what to do, as a refusal no retry or reset lifts (never a usage limit or a key
 * problem). Any other failure comes back as it is.
 */
export function withAgentNotAllowedFailure(
  instanceId: string,
  failure: OrchestrationV2ProviderFailure,
): OrchestrationV2ProviderFailure {
  const message = libraosAgentNotAllowedMessage(instanceId, failure.message);
  if (message === null) return failure;
  return {
    ...failure,
    class: "permission_error",
    message,
    code: "agent_not_allowed",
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
  const lastError = libraosAgentNotAllowedMessage(session.providerInstanceId, session.lastError);
  return lastError === null || lastError === session.lastError
    ? session
    : { ...session, lastError };
}

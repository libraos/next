import {
  libraosAgentNotAllowedMessage,
  type OrchestrationV2ProviderFailure,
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

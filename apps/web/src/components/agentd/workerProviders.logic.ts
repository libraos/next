import type { AgentdWorkerProvider, AgentdWorkerProviderInput } from "@t3tools/contracts/agentd";

export type ProviderChoice = "always" | "ask" | "revoke";

/**
 * The Settings action a choice takes, or null when it changes nothing. "Ask again" turns down the
 * waiting request and keeps the binding; any other endpoint then waits for an owner again.
 */
export function providerActionFor(
  provider: AgentdWorkerProvider,
  choice: ProviderChoice,
  url: string,
  key: string,
): AgentdWorkerProviderInput | null {
  const request = provider.requests.at(-1);
  const pasted = key === "" ? {} : { key };
  switch (choice) {
    case "always":
      if (request !== undefined) {
        return {
          action: "approve",
          id: request.approval,
          tool: provider.tool,
          url: request.url,
          shownKeyFile: request.keyFile,
          ...pasted,
        };
      }
      return url.trim() === ""
        ? null
        : { action: "bind", tool: provider.tool, url: url.trim(), ...pasted };
    case "ask":
      return request === undefined ? null : { action: "cancel", id: request.approval };
    case "revoke":
      return provider.origin === null ? null : { action: "revoke", tool: provider.tool };
  }
}

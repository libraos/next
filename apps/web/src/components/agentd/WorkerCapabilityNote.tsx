import { AGENTD_WORKER_CAPABILITIES, type AgentdWorkerTool } from "@t3tools/contracts/agentd";
import { T } from "gt-react";

export function WorkerCapabilityNote({ worker }: { readonly worker: AgentdWorkerTool | null }) {
  if (worker === null) return null;
  const capabilities = AGENTD_WORKER_CAPABILITIES[worker];
  return (
    <span className="block text-muted-foreground text-xs">
      {worker === "antigravity" ? (
        <T>
          Antigravity runs Gemini models through a gateway and has no sandbox. LibraOS Engine
          refuses what a block rule covers and refuses ask rules.
        </T>
      ) : capabilities.permissionBridge ? (
        <T>Claude Code checks command rules through its permission hook.</T>
      ) : capabilities.sandbox ? (
        <T>
          Codex supports a sandbox. Command rules can be advisory; native permission answers are
          unavailable.
        </T>
      ) : capabilities.commandRules === "deny" ? (
        <T>
          opencode supports deny rules. LibraOS Engine refuses ask rules and command rules it cannot
          enforce.
        </T>
      ) : (
        <T>
          Pi has no sandbox, network restrictions, command rules or permission prompts. LibraOS
          Engine refuses policies Pi cannot enforce. Answers start a new session; session resume is
          unavailable.
        </T>
      )}
    </span>
  );
}

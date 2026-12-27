// Settings → Workers: which of this environment's gateways a tool's local workers use, and the
// gateway a cloud task runs on. agentd is given the gateway's key as the path of the secret-store
// file, never the key: it reads the file again on each retry and resupply.
import {
  AgentdCommandError,
  type AgentdWorkerGateway,
  type AgentdWorkerGatewayInput,
} from "@t3tools/contracts/agentd";
import {
  type CustomGatewayCloudProblem,
  type CustomGatewayError,
  type CustomGatewayList,
  type CustomGatewaySummary,
  customGatewayAgentsOf,
  customGatewayCloudEndpoint,
  customGatewayCloudProblem,
  customGatewayWorkerUrl,
} from "@t3tools/contracts/customGateway";
import * as Effect from "effect/Effect";

import { customGatewayKeySecret } from "../gateway/gatewaySetup.ts";
import type { AgentdCloudEndpoint } from "./agentdCommands.ts";

/** The gateway's key in the server's secret store, as a file agentd reads. */
export const workerGatewayKeyFile = (
  secretsDir: string,
  join: (...parts: ReadonlyArray<string>) => string,
  id: string,
) => join(secretsDir, `${customGatewayKeySecret(id)}.bin`);

export interface WorkerGatewayChoice {
  readonly url: string;
  readonly keyFile: string | null;
  readonly model: string;
}

/** The setting for the chosen gateway, or why it cannot be one. */
export function workerGatewayChoice(
  input: AgentdWorkerGatewayInput & { readonly gateway: {} },
  gateways: ReadonlyArray<CustomGatewaySummary>,
  keyFile: (id: string) => string,
): WorkerGatewayChoice | { readonly refused: string } {
  const refuse = (refused: string) => ({ refused });
  const gateway = gateways.find((candidate) => candidate.id === input.gateway.id);
  if (gateway === undefined) return refuse("That gateway is no longer in Providers.");
  if (!customGatewayAgentsOf(gateway.format).includes(input.tool)) {
    return refuse(`${gateway.name} does not speak the format ${input.tool} needs.`);
  }
  if (!gateway.models.includes(input.gateway.model)) {
    return refuse(`${gateway.name} does not offer ${input.gateway.model}.`);
  }
  return {
    url: customGatewayWorkerUrl(input.tool, gateway.url),
    keyFile: gateway.hasKey ? keyFile(gateway.id) : null,
    model: input.gateway.model,
  };
}

/** The record of which gateway each tool was last given, as stored beside the server's state. */
export function readWorkerGatewayRecord(text: string): AgentdWorkerGateway["chosen"] {
  let raw: unknown = null;
  try {
    raw = JSON.parse(text);
  } catch {
    // An unreadable record is no record.
  }
  const entries = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const id = (tool: string) => (typeof entries[tool] === "string" ? entries[tool] : null);
  return {
    claude: id("claude"),
    codex: id("codex"),
    opencode: id("opencode"),
    pi: id("pi"),
    antigravity: id("antigravity"),
  };
}

export const workerGatewayRecordText = (chosen: AgentdWorkerGateway["chosen"]): string =>
  JSON.stringify(chosen);

const cloudRefusals = {
  "not-https": (name) =>
    `${name} doesn’t use https, so a cloud task can’t send its key to it. Run the task on this computer.`,
  port: (name) =>
    `${name} isn’t on port 443, the only port a cloud task can reach. Run the task on this computer.`,
  credentials: (name) =>
    `${name}’s URL holds a user, password or query, which a cloud task can’t carry. Remove it in Providers, or run the task on this computer.`,
  private: (name) =>
    `${name} is on a private network, which a cloud task can’t reach. Run the task on this computer.`,
} satisfies Record<CustomGatewayCloudProblem, (name: string) => string>;

/** The endpoint a cloud task on the gateway runs on, or why Engine would refuse it. */
export function cloudGatewayEndpoint(
  id: string,
  gateways: ReadonlyArray<CustomGatewaySummary>,
  keyFile: (id: string) => string,
): AgentdCloudEndpoint | { readonly refused: string } {
  const gateway = gateways.find((candidate) => candidate.id === id);
  if (gateway === undefined)
    return { refused: "That gateway is no longer in Providers, so nothing was submitted." };
  if (!gateway.hasKey)
    return {
      refused: `${gateway.name} has no key saved, so a cloud task can’t use it. Add its key in Providers.`,
    };
  const problem = customGatewayCloudProblem(gateway.url);
  if (problem !== null) return { refused: cloudRefusals[problem](gateway.name) };
  return {
    url: customGatewayCloudEndpoint(gateway.format, gateway.url),
    format: gateway.format,
    keyFile: keyFile(gateway.id),
  };
}

/** A Start's gateway read from Providers; null when the task names none. */
export const cloudGatewayReader =
  (list: Effect.Effect<CustomGatewayList, CustomGatewayError>, keyFile: (id: string) => string) =>
  (id: string | undefined): Effect.Effect<AgentdCloudEndpoint | null, AgentdCommandError> =>
    id === undefined
      ? Effect.succeed(null)
      : list.pipe(
          Effect.mapError(
            (error) => new AgentdCommandError({ message: error.message, notSetUp: false }),
          ),
          Effect.flatMap(({ gateways }) => {
            const made = cloudGatewayEndpoint(id, gateways, keyFile);
            return "refused" in made
              ? Effect.fail(new AgentdCommandError({ message: made.refused, notSetUp: false }))
              : Effect.succeed(made);
          }),
        );

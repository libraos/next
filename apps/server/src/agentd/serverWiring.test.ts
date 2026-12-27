// oxlint-disable effecttsgo/node-builtin-import -- reads the wiring as text: what a layer provides is not observable from outside.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";

// Each of these is read optionally or runs for its effect, so the server still compiles and starts
// without it and the feature is silently off. An upstream merge that rewrites these files must keep them.
const SERVER = "../server.ts";
const WIRING: ReadonlyArray<readonly [file: string, block: string, wired: string, why: string]> = [
  [
    "../provider/ProviderHostLive.ts",
    "layer",
    "...(endpointKeyModels ? { endpointKeyModels } : {}),",
    "opencode and Pi list only the models a Gateway key serves",
  ],
  [
    "../provider/ProviderInstanceRegistryHydration.ts",
    "layer",
    "drivers: BUILT_IN_DRIVERS.map(withLibraosRelay),",
    "the LibraOS agents send their requests through the model relay",
  ],
  [
    SERVER,
    "layerOrchestrationV2Runtime",
    "Layer.provide(AgentdPlugins.layerLive)",
    "a thread's plugins reach its agent",
  ],
  [
    SERVER,
    "layerOrchestrationV2Runtime",
    "Layer.provide(CloudHandoffRule.layer)",
    "Run tasks on applies to a chat agent's turn",
  ],
  [
    SERVER,
    "layerOrchestrationV2Runtime",
    "Layer.provide(ThreadTaskWakes.layer)",
    "a finished task wakes its thread",
  ],
  [
    SERVER,
    "layerOrchestrationV2Runtime",
    "Layer.provide(layerGatewayMcp)",
    "a connected gateway's MCP servers reach the agent",
  ],
  [
    SERVER,
    "layerRuntimeCoreDependenciesBase",
    "(yield* WorkspaceTurnHolds.WorkspaceTurnHolds).start()",
    "a running turn keeps its Cloud workspace in use",
  ],
  [
    SERVER,
    "layerRuntimeCoreDependenciesBase",
    "GatewayKeyRestart.layer,",
    "agents restart on a new Gateway key",
  ],
  [
    SERVER,
    "layerRuntimeCoreDependenciesBase",
    "AgentdWorkspaceModelGateway.layer.pipe(",
    "a workspace on its own gateway lists that gateway's models",
  ],
  [
    SERVER,
    "layerRuntimeCoreDependenciesBase",
    "CompanyWorkspaces.layer,",
    "a company gateway's workspaces open again after a new key (core#2155)",
  ],
  [
    SERVER,
    "layerRuntimeCoreDependenciesBase",
    "GatewayCodexDefault.layer,",
    "Codex is the Gateway's default agent",
  ],
  [
    SERVER,
    "layerRuntimeCoreDependenciesBase",
    "LibraosModelRelay.layer.pipe(Layer.provide(ServerSecretStore.layer))",
    "the LibraOS agents start with the model relay's address (libraos/cloud#917)",
  ],
  [SERVER, "layerMakeRoutes", "FolderCopyHttp.layer.pipe(", "a folder is copied between machines"],
  [
    SERVER,
    "layerMakeRoutes",
    "ThreadHandoff.layer.pipe(Layer.provide(ProjectionStoreV2.layer),Layer.provide(layerPeerHttpClient),",
    "a thread's files move through the relay",
  ],
  [
    SERVER,
    "layerApplication",
    "yield* applyDevLibraosOrigins;",
    "a dev build compares endpoints with its own Gateway",
  ],
  [SERVER, "layerApplication", "RelayHostLayer.layer,", "the phone relay runs"],
  [
    SERVER,
    "layerApplication",
    "McpClientOAuth.layer.pipe(Layer.provide(ServerSecretStore.layer),Layer.provide(layerServerEnvironment),",
    "an MCP sign-in's link names this machine",
  ],
  [
    SERVER,
    "layerApplication",
    "Layer.provide(Layer.succeed(BundledGit, bundledGit))",
    "Windows uses the Git the app ships",
  ],
];

const squeeze = (text: string) => text.replace(/\s+/g, "");

const block = (file: string, name: string): string => {
  const source = NodeFS.readFileSync(NodePath.join(import.meta.dirname, file), "utf8");
  const start = source.search(new RegExp(`\\n(?:export )?const ${name}\\b`));
  if (start < 0) return "";
  const end = source.slice(start + 1).search(/\n(?:export )?const \w+\b/);
  return squeeze(end < 0 ? source.slice(start) : source.slice(start, start + 1 + end));
};

const CASES = WIRING.map(([file, name, wired, why]) => ({
  at: `${NodePath.basename(file)} ${name}`,
  file,
  name,
  wired,
  why,
}));

describe("the server keeps our wiring", () => {
  it.each(CASES)("$at: $why", ({ file, name, wired }) => {
    expect(block(file, name)).toContain(squeeze(wired));
  });
});

// A cloud workspace on its own gateway (core#2263): the models text may go to there unasked.
import {
  type CustomGatewayAgent,
  isWorkspaceGatewayInstanceId,
} from "@t3tools/contracts/customGateway";
import {
  DEFAULT_MODEL_BY_PROVIDER,
  DEFAULT_TEXT_GENERATION_MODEL,
  DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER,
  isOpenCodePublicModel,
} from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  ProviderDriverKind,
  type ProviderInstanceConfigMap,
  ProviderInstanceId,
} from "@t3tools/contracts/providerInstance";

import { readCustomModelEntries } from "./model.ts";

const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");
const CLAUDE_MODEL = /claude/i;
const SMALL_CLAUDE_MODEL = /haiku/i;
const SMALL_GPT_MODEL =
  /^(?:gpt-\d[\w.]*(?:-codex)?|o\d+)-(?:luna|mini|nano)(?:-\d{4}-\d\d-\d\d)?$/i;
const GEMINI_MODEL = /gemini/i;
const OPENAI_MODEL = /^(?:openai\/)?(?:gpt-|o\d|codex)/i;

const AGENTS: ReadonlyArray<CustomGatewayAgent> = [
  "claude",
  "codex",
  "opencode",
  "pi",
  "antigravity",
];

/** A listed model's name without its maker (`anthropic/claude-haiku-5-5`). */
const bareName = (slug: string) => slug.slice(slug.lastIndexOf("/") + 1);

const customModelsOf = (current: ProviderInstanceConfigMap, instanceId: ProviderInstanceId) =>
  (current[instanceId]?.config as { readonly customModels?: unknown } | undefined)?.customModels;

const listedOn = (
  current: ProviderInstanceConfigMap,
  agent: CustomGatewayAgent,
): ReadonlyArray<ModelSelection> => {
  const instanceId = ProviderInstanceId.make(`gw-workspace-${agent}`);
  return readCustomModelEntries(customModelsOf(current, instanceId)).map(({ slug }) => ({
    instanceId,
    model: slug,
  }));
};

/** `selections` with the ones of the model named `preferred` first. */
const preferring = (selections: ReadonlyArray<ModelSelection>, preferred: string | undefined) => [
  ...selections.filter(({ model }) => bareName(model) === preferred),
  ...selections.filter(({ model }) => bareName(model) !== preferred),
];

/** False for a model the workspace's gateway stopped listing on the agent `selection` names. */
export function isListedByWorkspaceGateway(
  current: ProviderInstanceConfigMap,
  selection: ModelSelection,
): boolean {
  if (!isWorkspaceGatewayInstanceId(selection.instanceId)) return true;
  if (!Object.hasOwn(current, selection.instanceId)) return false;
  // opencode's and some Antigravity agents' lists are not in the settings.
  const models = customModelsOf(current, selection.instanceId);
  return (
    models === undefined ||
    readCustomModelEntries(models).some(({ slug }) => slug === selection.model)
  );
}

/**
 * What new threads may start on, best first and whether or not the agent is on: LibraOS's own default
 * model, else any Claude model, on the gateway's Claude Code, then a GPT model on its Codex, then a
 * Gemini model on its Antigravity. A gateway can list its dearest model first (core#2179).
 */
export const workspaceDefaultModels = (
  current: ProviderInstanceConfigMap,
): ReadonlyArray<ModelSelection> => [
  ...preferring(
    listedOn(current, "claude").filter(({ model }) => CLAUDE_MODEL.test(model)),
    DEFAULT_MODEL_BY_PROVIDER[CLAUDE_DRIVER],
  ),
  ...listedOn(current, "codex").filter(({ model }) => OPENAI_MODEL.test(model)),
  ...listedOn(current, "antigravity").filter(({ model }) => GEMINI_MODEL.test(model)),
];

/**
 * What may write titles, commit messages and the like unasked, best first and whether or not the
 * agent is on: a small Claude model the gateway lists, a small GPT model, the default of new threads,
 * then whatever else it lists. Null off such a workspace, which has none of its gateway's agents.
 */
export function workspaceTextModels(
  current: ProviderInstanceConfigMap,
  threads: ModelSelection | null | undefined,
): ReadonlyArray<ModelSelection> | null {
  if (!Object.keys(current).some(isWorkspaceGatewayInstanceId)) return null;
  const small = (agent: CustomGatewayAgent, name: RegExp, preferred: string | undefined) =>
    preferring(
      listedOn(current, agent).filter(({ model }) => name.test(bareName(model))),
      preferred,
    );
  return [
    ...small(
      "claude",
      SMALL_CLAUDE_MODEL,
      DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER[CLAUDE_DRIVER],
    ),
    ...small("codex", SMALL_GPT_MODEL, DEFAULT_TEXT_GENERATION_MODEL),
    ...(threads &&
    isWorkspaceGatewayInstanceId(threads.instanceId) &&
    isListedByWorkspaceGateway(current, threads)
      ? [{ instanceId: threads.instanceId, model: threads.model }]
      : []),
    ...workspaceDefaultModels(current),
    ...AGENTS.flatMap((agent) => listedOn(current, agent)),
  ].filter(({ model }) => !isOpenCodePublicModel(model));
}

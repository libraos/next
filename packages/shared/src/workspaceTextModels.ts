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
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";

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

/**
 * A cloud workspace on its own gateway. Its server says so before that gateway has listed a model;
 * one from before it did is known by the gateway's agents.
 */
export const isOnWorkspaceGateway = (
  settings: Pick<ServerSettings, "providerInstances" | "workspaceTextModel">,
): boolean =>
  settings.workspaceTextModel != null ||
  Object.keys(settings.providerInstances).some(isWorkspaceGatewayInstanceId);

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
 * then whatever else it lists. Empty while it lists nothing; null off such a workspace.
 */
export function workspaceTextModels(
  settings: Pick<
    ServerSettings,
    "providerInstances" | "workspaceTextModel" | "defaultModelSelection"
  >,
): ReadonlyArray<ModelSelection> | null {
  if (!isOnWorkspaceGateway(settings)) return null;
  const { providerInstances: current, defaultModelSelection: threads } = settings;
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

/** What writes text until the person picks a model, and what Reset goes back to. */
export const automaticTextModel = (
  settings: Parameters<typeof workspaceTextModels>[0],
): ModelSelection =>
  settings.workspaceTextModel ??
  workspaceTextModels(settings)?.[0] ??
  DEFAULT_SERVER_SETTINGS.textGenerationModelSelection;

const isSameModel = (a: ModelSelection, b: ModelSelection) =>
  a.instanceId === b.instanceId && a.model === b.model;

/** The text model is still the one the app chose. Settings can't tell it from the same one picked. */
export const isTextModelAutomatic = (settings: ServerSettings): boolean =>
  isSameModel(
    settings.textGenerationModelSelection,
    settings.workspaceTextModel ?? DEFAULT_SERVER_SETTINGS.textGenerationModelSelection,
  );

/**
 * Whether the app may write text with `selection` though nobody picked it for that: the text model
 * itself, else none of OpenCode's public models and, in a workspace, none off its gateway.
 */
export const isTextModelAllowedUnasked = (
  settings: ServerSettings,
  selection: ModelSelection,
): boolean =>
  isSameModel(selection, settings.textGenerationModelSelection) ||
  (!isOpenCodePublicModel(selection.model) &&
    (!isOnWorkspaceGateway(settings) || isWorkspaceGatewayInstanceId(selection.instanceId)));

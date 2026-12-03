import * as Schema from "effect/Schema";

// The hosted knowledge base: LibraOS Engine uploads its ledger to the LibraOS workspace and keeps
// it in sync. Engine does the work with its own key file; the app asks it each time and keeps no copy.

/** Why the switch is not offered. */
export const AgentdHostedKnowledgeReason = Schema.Literals([
  /** LibraOS Engine is missing or not set up on this computer. */
  "notSetUp",
  /** Engine's End User Agreement was never accepted here; only the person accepts it. */
  "eulaNotAccepted",
  /** This Engine has no `cloud connect`. */
  "engineTooOld",
  /** A local Runtime is configured: Engine searches it and uploads nothing to the cloud. */
  "runtimeConfigured",
  /** The key lacks a scope the knowledge base needs; it is changed on Console's API keys page. */
  "missingScope",
  /** Turned on, but the knowledge base answered with an error. */
  "notUsable",
]);
export type AgentdHostedKnowledgeReason = typeof AgentdHostedKnowledgeReason.Type;

export const AgentdHostedKnowledgeStatus = Schema.Struct({
  state: Schema.Literals(["off", "on", "unavailable"]),
  /** Turned on in LibraOS Engine, whether or not it works, so Turn off is offered. */
  connected: Schema.Boolean,
  /** The workspace address it uploads to, when Engine named it. */
  url: Schema.optionalKey(Schema.String),
  collection: Schema.optionalKey(Schema.String),
  /** on: documents in the collection, by the workspace's record. */
  documents: Schema.optionalKey(Schema.Number),
  /** on: the collection's size as Engine wrote it ("1.2 MB", or "1.2 MB of 100 MB"). */
  size: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(AgentdHostedKnowledgeReason),
  /** missingScope: the scope the key lacks. */
  scope: Schema.optionalKey(Schema.String),
  /** notUsable and notSetUp: Engine's own words, never the key. */
  message: Schema.optionalKey(Schema.String),
});
export type AgentdHostedKnowledgeStatus = typeof AgentdHostedKnowledgeStatus.Type;

export const AgentdHostedKnowledgePreviewInput = Schema.Struct({
  /** The workspace's https address; none takes the one LibraOS Engine already has. */
  url: Schema.optionalKey(Schema.String),
});
export type AgentdHostedKnowledgePreviewInput = typeof AgentdHostedKnowledgePreviewInput.Type;

/** What `cloud connect --dry-run` would upload: the whole ledger on this computer. */
export const AgentdHostedKnowledgePreview = Schema.Struct({
  url: Schema.String,
  collection: Schema.String,
  documents: Schema.Number,
  bytes: Schema.Number,
  counts: Schema.Struct({
    pullRequests: Schema.Number,
    issues: Schema.Number,
    testRuns: Schema.Number,
    handoffs: Schema.Number,
    sessions: Schema.Number,
  }),
  /** The file Engine sends the key from: a path, never the key. */
  keyFile: Schema.String,
});
export type AgentdHostedKnowledgePreview = typeof AgentdHostedKnowledgePreview.Type;

export const AgentdHostedKnowledgeConnectInput = Schema.Struct({
  /** The address the preview showed and the person confirmed. */
  url: Schema.String,
});
export type AgentdHostedKnowledgeConnectInput = typeof AgentdHostedKnowledgeConnectInput.Type;

export const AgentdHostedKnowledgeConnected = Schema.Struct({
  uploaded: Schema.Number,
  failed: Schema.Number,
  /** Engine's note, such as documents left for its next sync. */
  note: Schema.optionalKey(Schema.String),
});
export type AgentdHostedKnowledgeConnected = typeof AgentdHostedKnowledgeConnected.Type;

export const AgentdHostedKnowledgeDisconnectInput = Schema.Struct({
  /** Also delete the uploaded copy from the workspace; otherwise it stays there. */
  deleteCopy: Schema.Boolean,
});
export type AgentdHostedKnowledgeDisconnectInput = typeof AgentdHostedKnowledgeDisconnectInput.Type;

export const AgentdHostedKnowledgeDisconnected = Schema.Struct({
  /** The uploaded copy was deleted; false: it stays in the workspace. */
  deleted: Schema.Boolean,
});
export type AgentdHostedKnowledgeDisconnected = typeof AgentdHostedKnowledgeDisconnected.Type;

export const AgentdHostedKnowledgeErrorReason = Schema.Literals([
  "notSetUp",
  "eulaNotAccepted",
  "engineTooOld",
  "runtimeConfigured",
  "missingScope",
  /** Engine knows no workspace address: the person types it. */
  "needsAddress",
  /** The address typed is not an https URL. */
  "invalidAddress",
  /** Engine has no LibraOS key file for the cloud. */
  "noKey",
  /** The workspace refused the key. */
  "keyRefused",
  "failed",
]);
export type AgentdHostedKnowledgeErrorReason = typeof AgentdHostedKnowledgeErrorReason.Type;

export class AgentdHostedKnowledgeError extends Schema.TaggedError<AgentdHostedKnowledgeError>()(
  "AgentdHostedKnowledgeError",
  {
    reason: AgentdHostedKnowledgeErrorReason,
    message: Schema.String,
    scope: Schema.optionalKey(Schema.String),
  },
) {}

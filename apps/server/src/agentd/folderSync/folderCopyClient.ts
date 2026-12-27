import {
  type AgentdFolderSyncWaitReason,
  FOLDER_COPY_ACTIVITY_ROUTE,
  FOLDER_COPY_MANIFEST_ROUTE,
  FOLDER_COPY_OPEN_ROUTE,
  FOLDER_COPY_READ_ROUTE,
  FOLDER_COPY_RECEIVE_ROUTE,
  FolderCopyActivity,
  type FolderCopyChange,
  FolderCopyFile,
  FolderCopyManifest,
  FolderCopyOpened,
  type FolderCopyOpenInput,
  FolderCopyReceived,
} from "@t3tools/contracts/agentdFolderSync";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PeerLinkError } from "@t3tools/contracts/peerLink";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import { decodeFrames, encodeFrames, type Frame } from "./folderFrames.ts";
import * as FolderSyncAccess from "./FolderSyncAccess.ts";

/** Why a sync stopped before it was through, as the folder's state says it. */
export class FolderSyncStop extends Schema.TaggedError<FolderSyncStop>()("FolderSyncStop", {
  reason: Schema.String as Schema.Schema<AgentdFolderSyncWaitReason>,
  /** For the person to read, when there is more to say than the reason. */
  message: Schema.optionalKey(Schema.String),
  /** What it is about, when that is a file. */
  file: Schema.optionalKey(Schema.String),
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

const stop = (reason: AgentdFolderSyncWaitReason, cause?: unknown) =>
  new FolderSyncStop({ reason, ...(cause === undefined ? {} : { cause }) });

/** Longer than the workspace holds an unchanged activity. */
const ACTIVITY_TIMEOUT = Duration.seconds(75);
/** It reads and hashes every file of the copy. */
const MANIFEST_TIMEOUT = Duration.minutes(3);
/** A body of the largest size on a slow line. */
const FILES_TIMEOUT = Duration.minutes(15);

const Refusal = Schema.fromJsonString(Schema.Struct({ error: Schema.String }));
const decodeRefusal = Schema.decodeUnknownOption(Refusal);
const decodeManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(FolderCopyManifest));
const decodeActivity = Schema.decodeUnknownEffect(Schema.fromJsonString(FolderCopyActivity));
const decodeOpened = Schema.decodeUnknownEffect(Schema.fromJsonString(FolderCopyOpened));
const decodeReceived = Schema.decodeUnknownEffect(Schema.fromJsonString(FolderCopyReceived));

const fromLink = (error: PeerLinkError) =>
  stop(
    error.reason === "unreachable"
      ? "workspace_unreachable"
      : error.reason === "unknown_link" || error.reason === "expired"
        ? "workspace_gone"
        : error.reason === "incompatible"
          ? "workspace_older"
          : "failed",
    error,
  );

/** The copy one computer asks for, and the account and workspace it is in. */
export interface CopyPlace {
  readonly account: string;
  readonly workspace: string;
  readonly environmentId: EnvironmentId;
  readonly copy: string;
}

export type FolderCopyClient = Effect.Success<typeof makeFolderCopyClient>;

/** Asks a workspace's server for the copy of a folder, over this server's link to it. */
export const makeFolderCopyClient = Effect.gen(function* () {
  const links = yield* PeerLinks.PeerLinks;
  const http = yield* HttpClient.HttpClient;
  const access = yield* FolderSyncAccess.FolderSyncAccess;

  /** Nothing goes to a workspace of an account that isn't signed in here any more. */
  const ownedNow = Effect.fn("FolderCopyClient.ownedNow")(function* (place: CopyPlace) {
    if ((yield* access.account) !== place.account) return yield* stop("signed_out");
  });

  /** The link, made again when it is gone: signing out ends it, and signing in brings it back. */
  const resolve = Effect.fn("FolderCopyClient.resolve")(function* (place: CopyPlace) {
    yield* ownedNow(place);
    const { environmentId } = place;
    const known = yield* links.get(environmentId).pipe(Effect.mapError(fromLink));
    if (Option.isNone(known) || known.value.lastError !== null) {
      const linked = yield* access.link(place.workspace).pipe(
        Effect.mapError(
          ({ reason, message }) =>
            new FolderSyncStop({
              reason:
                reason === "gone"
                  ? "workspace_gone"
                  : reason === "unreachable"
                    ? "workspace_unreachable"
                    : "failed",
              message,
            }),
        ),
      );
      // Another workspace has the name now.
      if (linked !== environmentId) return yield* stop("workspace_gone");
    }
    const resolved = yield* links.resolve(environmentId).pipe(Effect.mapError(fromLink));
    if (resolved.capabilities.folderCopies !== true) return yield* stop("workspace_older");
    return resolved;
  });

  const ask = Effect.fn("FolderCopyClient.ask")(function* (
    place: CopyPlace,
    route: string,
    timeout: Duration.Duration,
    options: { readonly body?: Uint8Array; readonly query?: Record<string, string> } = {},
  ) {
    const { url, token } = yield* resolve(place);
    const query = new URLSearchParams({ copy: place.copy, ...options.query });
    const target = `${url}${route}?${query}`;
    const request =
      options.body === undefined
        ? HttpClientRequest.get(target)
        : HttpClientRequest.post(target).pipe(
            HttpClientRequest.setBody(
              HttpBody.uint8Array(options.body, "application/octet-stream"),
            ),
          );
    const { status, headers, body } = yield* http
      .execute(request.pipe(HttpClientRequest.setHeader("authorization", `Bearer ${token}`)))
      .pipe(
        Effect.flatMap((response) =>
          response.arrayBuffer.pipe(
            Effect.map((buffer) => ({
              status: response.status,
              headers: response.headers,
              body: new Uint8Array(buffer),
            })),
          ),
        ),
        Effect.timeout(timeout),
        // Without its cause: a request error names the address and the token's header.
        Effect.mapError(() => stop("workspace_unreachable")),
      );
    if (status === 200) {
      const renewed = Option.flatMap(
        Option.fromNullishOr(headers[McpInvocationContext.LINK_EXPIRES_AT_HEADER]),
        DateTime.make,
      );
      if (Option.isSome(renewed)) yield* links.recordExpiry(place.environmentId, renewed.value);
      return body;
    }
    const error = Option.getOrUndefined(decodeRefusal(new TextDecoder().decode(body)))?.error;
    if (status === 404) return yield* stop(error === "copy_missing" ? error : "workspace_older");
    if (status === 401 || status === 403) {
      // The next ask makes the link again.
      yield* links.recordOutcome(place.environmentId, {
        error: "The workspace refused this computer’s link.",
      });
      return yield* stop("workspace_unreachable");
    }
    if (error === "too_many_files") return yield* stop(error);
    if (error === "disk_full") return yield* stop("workspace_disk_full");
    // The relay or a proxy answers for a server that is starting or gone.
    return yield* stop(error === undefined ? "workspace_unreachable" : "failed");
  });

  const readAs =
    <A>(decode: (text: string) => Effect.Effect<A, Schema.SchemaError>) =>
    (body: Uint8Array) =>
      decode(new TextDecoder().decode(body)).pipe(
        Effect.mapError((cause) => stop("workspace_older", cause)),
      );
  const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

  return {
    /** Makes the copy, or finds it. */
    open: Effect.fn("FolderCopyClient.open")(function* (place: CopyPlace, name: string) {
      const input = { copy: place.copy, name } satisfies FolderCopyOpenInput;
      return yield* ask(place, FOLDER_COPY_OPEN_ROUTE, MANIFEST_TIMEOUT, {
        body: bytesOf(input),
      }).pipe(Effect.flatMap(readAs(decodeOpened)));
    }),
    /** What its agents do, once that isn't `seen` any more or after a while. */
    activity: Effect.fn("FolderCopyClient.activity")(function* (
      place: CopyPlace,
      seen: string | null,
    ) {
      return yield* ask(
        place,
        FOLDER_COPY_ACTIVITY_ROUTE,
        ACTIVITY_TIMEOUT,
        seen === null ? {} : { query: { seen } },
      ).pipe(Effect.flatMap(readAs(decodeActivity)));
    }),
    manifest: Effect.fn("FolderCopyClient.manifest")(function* (place: CopyPlace) {
      return yield* ask(place, FOLDER_COPY_MANIFEST_ROUTE, MANIFEST_TIMEOUT).pipe(
        Effect.flatMap(readAs(decodeManifest)),
      );
    }),
    /** The files that still have the content asked for, by path. */
    read: Effect.fn("FolderCopyClient.read")(function* (
      place: CopyPlace,
      files: ReadonlyArray<FolderCopyFile>,
    ) {
      const body = yield* ask(place, FOLDER_COPY_READ_ROUTE, FILES_TIMEOUT, {
        body: bytesOf({ files }),
      });
      const frames = decodeFrames(body, FolderCopyFile);
      if (frames === null) return yield* stop("workspace_unreachable");
      return new Map(frames.map(({ head, bytes }) => [head.path, bytes]));
    }),
    receive: Effect.fn("FolderCopyClient.receive")(function* (
      place: CopyPlace,
      changes: ReadonlyArray<Frame<FolderCopyChange>>,
    ) {
      const { results } = yield* ask(place, FOLDER_COPY_RECEIVE_ROUTE, FILES_TIMEOUT, {
        body: encodeFrames(changes),
      }).pipe(Effect.flatMap(readAs(decodeReceived)));
      if (results.length !== changes.length) return yield* stop("workspace_older");
      return results;
    }),
  };
});

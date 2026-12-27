import {
  AGENTD_FOLDER_SYNC_MAX_BYTES,
  FOLDER_COPY_ACTIVITY_ROUTE,
  FOLDER_COPY_MANIFEST_ROUTE,
  FOLDER_COPY_OPEN_ROUTE,
  FOLDER_COPY_READ_ROUTE,
  FOLDER_COPY_RECEIVE_ROUTE,
  FolderCopyActivity,
  FolderCopyChange,
  FolderCopyId,
  FolderCopyManifest,
  FolderCopyOpened,
  FolderCopyOpenInput,
  FolderCopyReadInput,
  FolderCopyReceived,
} from "@t3tools/contracts/agentdFolderSync";
import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import * as ByteSize from "effect/ByteSize";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import { allowLongUpload } from "../../httpResponseErrorGuard.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { decodeFrames, encodeFrames, MAX_FRAMES, MAX_FRAMES_BYTES } from "./folderFrames.ts";
import * as FolderCopies from "./FolderCopies.ts";

// Routes and not MCP tools, so no agent's tool list can hold them. Only the session of a link with
// full access is let in, which could start an agent here that writes the same files.

const NO_STORE = { "cache-control": "no-store" };
/** One file of the largest size, or many small ones, with their heads. */
const MAX_BODY_BYTES = AGENTD_FOLDER_SYNC_MAX_BYTES + MAX_FRAMES_BYTES;

const refusal = (status: number, error: string) =>
  HttpServerResponse.jsonUnsafe({ error }, { status, headers: NO_STORE });

class Refused extends Schema.TaggedError<Refused>()("Refused", {
  status: Schema.Number,
  error: Schema.String,
}) {}

const admit = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (request.headers.origin !== undefined)
    return yield* new Refused({ status: 403, error: "origin_not_allowed" });
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  // Verifying renews the link's session, as each `/mcp` call does.
  const session = yield* auth.authenticateMcpClient(request).pipe(Effect.option);
  if (Option.isNone(session)) return yield* new Refused({ status: 401, error: "unauthorized" });
  const client = session.value;
  const settings = yield* ServerSettings.ServerSettingsService;
  if (settings.managedPolicy?.limits?.linkedEnvironments === false)
    return yield* new Refused({ status: 403, error: "linked_environments_off" });
  if (!client.peerLink || client.access !== "full-access")
    return yield* new Refused({ status: 403, error: "not_a_full_link" });
  return { request, linkExpiresAt: client.linkExpiresAt };
});

const badRequest = new Refused({ status: 400, error: "invalid_request" });
const isCopyId = Schema.is(FolderCopyId);

const copyOf = (request: HttpServerRequest.HttpServerRequest) => {
  const params = new URLSearchParams(request.url.split("?", 2)[1] ?? "");
  const copy = params.get("copy");
  return isCopyId(copy) ? Effect.succeed({ copy, params }) : Effect.fail(badRequest);
};

const bodyOf = (request: HttpServerRequest.HttpServerRequest) => {
  // The relay has its own pace: the usual limit for a request is for one that comes directly.
  allowLongUpload(NodeHttpServerRequest.toIncomingMessage(request));
  return request.arrayBuffer.pipe(
    Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_BODY_BYTES)),
    Effect.map((buffer) => new Uint8Array(buffer)),
    Effect.mapError(() => badRequest),
  );
};
const jsonOf = <A>(
  request: HttpServerRequest.HttpServerRequest,
  decode: (text: string) => Effect.Effect<A, Schema.SchemaError>,
) =>
  bodyOf(request).pipe(
    Effect.flatMap((body) => decode(new TextDecoder().decode(body))),
    Effect.mapError(() => badRequest),
  );
const decodeOpen = Schema.decodeEffect(Schema.fromJsonString(FolderCopyOpenInput));
const decodeRead = Schema.decodeEffect(Schema.fromJsonString(FolderCopyReadInput));

const answer =
  <S extends Schema.ConstraintEncoder<unknown>>(schema: S) =>
  (value: S["Type"]) =>
    Schema.encodeEffect(schema)(value).pipe(
      Effect.map((body) => HttpServerResponse.jsonUnsafe(body, { headers: NO_STORE })),
    );

const isRefused = Schema.is(Refused);
const isCopyError = Schema.is(FolderCopies.FolderCopyError);

/** Admits the link, and answers every failure as the computer reads it. */
const served = Effect.fn("folderCopy.http")(
  function* <E, R>(
    handle: (
      request: HttpServerRequest.HttpServerRequest,
    ) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
  ) {
    const { request, linkExpiresAt } = yield* admit;
    const response = yield* handle(request);
    return linkExpiresAt === undefined
      ? response
      : HttpServerResponse.setHeader(
          response,
          McpInvocationContext.LINK_EXPIRES_AT_HEADER,
          DateTime.formatIso(linkExpiresAt),
        );
  },
  Effect.catch((error) => {
    if (isRefused(error)) return Effect.succeed(refusal(error.status, error.error));
    const reason = isCopyError(error) ? error.reason : "failed";
    return (
      reason === "failed"
        ? Effect.logWarning("A folder's copy could not be served", { cause: error })
        : Effect.void
    ).pipe(Effect.as(refusal(reason === "copy_missing" ? 404 : 500, reason)));
  }),
);

export const layerRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const copies = yield* FolderCopies.FolderCopies;
    return Layer.mergeAll(
      HttpRouter.add(
        "POST",
        FOLDER_COPY_OPEN_ROUTE,
        served(
          Effect.fnUntraced(function* (request) {
            const input = yield* jsonOf(request, decodeOpen);
            return yield* copies.open(input).pipe(Effect.flatMap(answer(FolderCopyOpened)));
          }),
        ),
      ),
      HttpRouter.add(
        "GET",
        FOLDER_COPY_ACTIVITY_ROUTE,
        served(
          Effect.fnUntraced(function* (request) {
            const { copy, params } = yield* copyOf(request);
            return yield* copies
              .activity(copy, params.get("seen"))
              .pipe(Effect.flatMap(answer(FolderCopyActivity)));
          }),
        ),
      ),
      HttpRouter.add(
        "GET",
        FOLDER_COPY_MANIFEST_ROUTE,
        served(
          Effect.fnUntraced(function* (request) {
            const { copy } = yield* copyOf(request);
            return yield* copies.manifest(copy).pipe(Effect.flatMap(answer(FolderCopyManifest)));
          }),
        ),
      ),
      HttpRouter.add(
        "POST",
        FOLDER_COPY_READ_ROUTE,
        served(
          Effect.fnUntraced(function* (request) {
            const { copy } = yield* copyOf(request);
            const { files } = yield* jsonOf(request, decodeRead);
            const frames = yield* copies.read(copy, files);
            return HttpServerResponse.uint8Array(encodeFrames(frames), {
              contentType: "application/octet-stream",
              headers: NO_STORE,
            });
          }),
        ),
      ),
      HttpRouter.add(
        "POST",
        FOLDER_COPY_RECEIVE_ROUTE,
        served(
          Effect.fnUntraced(function* (request) {
            const { copy } = yield* copyOf(request);
            const changes = decodeFrames(yield* bodyOf(request), FolderCopyChange);
            if (changes === null || changes.length > MAX_FRAMES) return yield* badRequest;
            return yield* copies
              .receive(copy, changes)
              .pipe(Effect.flatMap(answer(FolderCopyReceived)));
          }),
        ),
      ),
    );
  }),
);

/** What this server does for the folders a computer linked to it copied here. */
export const layer = layerRoutes.pipe(Layer.provide(FolderCopies.layer));

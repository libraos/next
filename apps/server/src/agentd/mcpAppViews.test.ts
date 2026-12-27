import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClient from "effect/http/HttpClient";

import { issueAssetUrl } from "../assets/AssetAccess.ts";
import * as AssetSigner from "../assets/AssetSigner.ts";
import * as NativeAppIconResolver from "../assets/NativeAppIconResolver.ts";
import * as WorkspacePreviewRevisions from "../assets/WorkspacePreviewRevisions.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerHttp from "../http.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectFaviconResolver from "../project/ProjectFaviconResolver.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as T3ProjectFileLoader from "../project/T3ProjectFileLoader.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BuiltInDrivers from "../sourceControl/builtInDrivers.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";

const layerConfig = ServerConfig.ServerConfig.layerTest(process.cwd(), {
  prefix: "t3-mcp-app-views-test-",
});

const layerAssets = Layer.mergeAll(
  NodeHttpPlatform.layer,
  Layer.mock(Orchestrator.OrchestratorV2)({ getTurnItem: () => Effect.succeed(null) }),
  layerConfig,
  WorkspacePaths.layer,
  ProjectFaviconResolver.layer.pipe(
    Layer.provide(WorkspacePaths.layer),
    Layer.provide(T3ProjectFileLoader.layer),
  ),
  NativeAppIconResolver.layer.pipe(Layer.provide(layerConfig)),
  AssetSigner.layer.pipe(
    Layer.provideMerge(ServerSecretStore.layer.pipe(Layer.provide(layerConfig))),
  ),
  WorkspacePreviewRevisions.layer,
  // Source-control media is another asset kind; these are never reached here.
  Layer.succeed(BuiltInDrivers.SourceControlDrivers, BuiltInDrivers.fromInstances([])),
  Layer.mock(RepositoryIdentityResolver.RepositoryIdentityResolver)({}),
).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

const ATTACHMENT_ID = "thread-1-00000000-0000-4000-8000-000000000360-html";

const fetchView = Effect.fn("McpAppViewsTest.fetchView")(function* (
  renderIntent: "mcp-app" | undefined,
) {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(config.attachmentsDir, { recursive: true });
  yield* fs.writeFileString(
    path.join(config.attachmentsDir, `${ATTACHMENT_ID}.html`),
    "<html><body>draft</body></html>",
  );
  const { relativeUrl } = yield* issueAssetUrl({
    resource: {
      _tag: "attachment",
      attachmentId: ATTACHMENT_ID,
      fileName: "outreach-draft.html",
      mimeType: "text/html",
      disposition: "inline",
      ...(renderIntent === undefined ? {} : { renderIntent }),
    },
  });
  const services = yield* Layer.build(
    HttpRouter.serve(ServerHttp.layerAssetRoute, { disableListenLog: true }).pipe(
      Layer.provideMerge(NodeHttpServer.layerTest),
    ),
  );
  const client = Context.get(services, HttpClient.HttpClient);
  return yield* client.execute(HttpClientRequest.get(relativeUrl));
});

const run = (enableMcpAppViews: boolean, renderIntent: "mcp-app" | undefined) =>
  fetchView(renderIntent).pipe(
    Effect.map((response) => response.status),
    Effect.scoped,
    Effect.provide(Layer.mergeAll(layerAssets, ServerSettings.layerTest({ enableMcpAppViews }))),
  );

describe("MCP app views switch", () => {
  it.effect("serves a view's HTML while views are on", () =>
    Effect.gen(function* () {
      expect(yield* run(true, "mcp-app")).toBe(200);
    }),
  );

  it.effect(
    "does not serve a view's HTML, even from a URL issued earlier, once views are off",
    () =>
      Effect.gen(function* () {
        expect(yield* run(false, "mcp-app")).toBe(404);
      }),
  );

  it.effect("leaves other HTML attachments alone when views are off", () =>
    Effect.gen(function* () {
      expect(yield* run(false, undefined)).toBe(200);
    }),
  );
});

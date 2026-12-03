import * as Effect from "effect/Effect";

import type { ResolvedAsset } from "../assets/AssetAccess.ts";
import { ServerSettingsService } from "../serverSettings.ts";

/**
 * With MCP app views off in this environment, a view's HTML is not served, whatever URL a client
 * still holds; the tool's text result stays. A settings read that fails refuses too.
 */
export const mcpAppViewRefused = Effect.fn("AgentdMcpAppViews.refused")(function* (
  asset: ResolvedAsset,
) {
  if (asset.kind !== "file" || asset.renderIntent !== "mcp-app") return false;
  const settings = yield* ServerSettingsService;
  return yield* settings.getSettings.pipe(
    Effect.map((current) => !current.enableMcpAppViews),
    Effect.orElseSucceed(() => true),
  );
});

import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import type { ReactNode } from "react";

import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "~/hooks/useSettings";
import { useAgentdPlugins } from "~/lib/agentdState";
import { useQuietThreadShell } from "~/state/entities";
import { Switch } from "../ui/switch";
import { usePluginOriginLabel } from "./AgentdPluginOrigin";
import { mcpAppViewPlugin } from "./mcpAppViews.logic";

/**
 * An MCP app view from a tool result, labelled with the plugin that gave its server. Views off in
 * its environment, or that plugin off for the thread's project: a line says so and the tool's text
 * result, shown above in the work log, is all there is.
 */
export function McpAppViewGate(props: {
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef | null;
  readonly server: string;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const originLabel = usePluginOriginLabel();
  const enabled = useEnvironmentSettings(props.environmentId, (s) => s.enableMcpAppViews);
  const projectId = useQuietThreadShell(props.threadRef)?.projectId ?? null;
  const plugins = useAgentdPlugins(props.environmentId, projectId);
  const from = mcpAppViewPlugin(plugins.data?.plugins, props.server);
  if (!enabled) {
    return (
      <p className="px-1 text-xs text-muted-foreground">
        <T>App views are off in this environment. The tool's text result is shown instead.</T>
      </p>
    );
  }
  if (from.kind === "off") {
    return (
      <p className="px-1 text-xs text-muted-foreground">
        {gt(
          "{plugin} is off, so its app view is not shown. The tool's text result is shown instead.",
          {
            plugin: from.plugin.name,
          },
        )}
      </p>
    );
  }
  // One shape whether or not the label is known yet, so the frame is not mounted again when it is.
  return (
    <>
      {from.kind === "on" ? (
        <p className="px-1 pb-1 text-xs text-muted-foreground">
          {gt("App view from {plugin} ({source})", {
            plugin: from.plugin.name,
            source: originLabel(from.plugin.origin),
          })}
        </p>
      ) : null}
      {props.children}
    </>
  );
}

/** The environment's switch for MCP app views, separate from each plugin's and connector's own. */
export function McpAppViewsSwitch({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const enabled = useEnvironmentSettings(environmentId, (s) => s.enableMcpAppViews);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  return (
    <label className="flex items-start justify-between gap-3 rounded-md border border-border p-3">
      <span className="grid gap-0.5">
        <span className="text-sm font-medium">
          <T>Show app views from tools</T>
        </span>
        <span className="text-xs text-muted-foreground">
          <T>
            A connector's tool can return a view, such as an email preview, shown in the chat in a
            sandboxed frame. Off, only the tool's text result is shown.
          </T>
        </span>
      </span>
      <Switch
        aria-label={gt("Show app views from tools")}
        checked={enabled}
        onCheckedChange={(next) => updateSettings({ enableMcpAppViews: next })}
      />
    </label>
  );
}

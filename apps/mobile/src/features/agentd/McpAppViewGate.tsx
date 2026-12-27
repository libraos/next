import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T } from "gt-react-native";
import type { ReactNode } from "react";

import { AppText as Text } from "../../components/ui/AppText";
import { useEnvironmentServerConfig } from "../../state/entities";

/**
 * An MCP app view, unless views are off in its environment (the server then refuses its HTML):
 * a line says so and the tool's text result in the work log is all there is. Until the
 * environment's config loads the view stays, as on web.
 */
export function McpAppViewGate(props: {
  readonly environmentId: EnvironmentId;
  readonly children: ReactNode;
}) {
  const config = useEnvironmentServerConfig(props.environmentId);
  if (config?.settings.enableMcpAppViews !== false) return props.children;
  return (
    <Text className="px-1 py-2 text-xs text-foreground-muted">
      <T>App views are off in this environment. The tool's text result is shown instead.</T>
    </Text>
  );
}

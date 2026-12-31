import { createFileRoute } from "@tanstack/react-router";
import { CodeSessions } from "../components/agentd/CodeSessions";
import { settledPageProject } from "../components/agentd/CodeSidebar";

export const Route = createFileRoute("/_chat/sessions")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { view?: "history" | "inbox"; project?: string } => {
    const project = settledPageProject(search);
    return project === undefined ? { view: "inbox" } : { view: "history", project };
  },
  component: SessionsRoute,
});

function SessionsRoute() {
  // The router keeps parameters that validateSearch dropped, such as an empty project.
  const project = settledPageProject(Route.useSearch());
  return <CodeSessions key={project ?? ""} project={project} />;
}

import { createFileRoute } from "@tanstack/react-router";
import { CodeSessions } from "../components/agentd/CodeSessions";

export const Route = createFileRoute("/_chat/sessions")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { view?: "history" | "inbox"; project?: string } =>
    search.view === "history" && typeof search.project === "string" && search.project.length > 0
      ? { view: "history", project: search.project }
      : { view: "inbox" },
  component: SessionsRoute,
});

function SessionsRoute() {
  const { project } = Route.useSearch();
  return <CodeSessions key={project ?? ""} project={project} />;
}

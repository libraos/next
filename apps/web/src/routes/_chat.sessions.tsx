import { createFileRoute } from "@tanstack/react-router";
import { CodeSessions } from "../components/agentd/CodeSessions";

export const Route = createFileRoute("/_chat/sessions")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { view?: "history" | "inbox"; project?: string } => ({
    view: search.view === "history" ? "history" : "inbox",
    ...(search.view === "history" && typeof search.project === "string" && search.project.length > 0
      ? { project: search.project }
      : {}),
  }),
  component: SessionsRoute,
});

function SessionsRoute() {
  const { view, project } = Route.useSearch();
  return (
    <CodeSessions
      key={JSON.stringify([view, project])}
      inbox={view !== "history"}
      project={project}
    />
  );
}

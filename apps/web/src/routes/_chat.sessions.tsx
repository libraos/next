import { createFileRoute } from "@tanstack/react-router";
import { CodeSessions } from "../components/agentd/CodeSessions";
import { settledPageMachine, settledPageProject } from "../components/agentd/CodeSidebar";

export const Route = createFileRoute("/_chat/sessions")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { view?: "history" | "inbox"; project?: string; machine?: string } => {
    const project = settledPageProject(search);
    if (project === undefined) return { view: "inbox" };
    const machine = settledPageMachine(search);
    return { view: "history", project, ...(machine === undefined ? {} : { machine }) };
  },
  component: SessionsRoute,
});

function SessionsRoute() {
  // The router keeps parameters that validateSearch dropped, such as an empty project.
  const search = Route.useSearch();
  const project = settledPageProject(search);
  const machine = project === undefined ? undefined : settledPageMachine(search);
  return (
    <CodeSessions key={`${project ?? ""}\n${machine ?? ""}`} project={project} machine={machine} />
  );
}

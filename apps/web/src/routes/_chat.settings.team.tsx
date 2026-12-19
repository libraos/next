import { createFileRoute } from "@tanstack/react-router";

import { validateTeamsSearch } from "../components/agentd/libraosTeams.logic";
import { TeamSettings } from "../components/agentd/TeamSettings";

function SettingsTeamRoute() {
  const { view, invite, new: openNew } = Route.useSearch();
  return (
    <TeamSettings
      {...(view === undefined ? {} : { view })}
      {...(invite === undefined ? {} : { invite })}
      {...(openNew === undefined ? {} : { new: openNew })}
    />
  );
}

export const Route = createFileRoute("/_chat/settings/team")({
  validateSearch: validateTeamsSearch,
  component: SettingsTeamRoute,
});

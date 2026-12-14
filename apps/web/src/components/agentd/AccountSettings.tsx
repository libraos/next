import { T } from "gt-react";

import { useGatewayEnvironment } from "../../lib/libraosGatewayState";
import { SettingsPageContainer } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { LibraosAccountCard } from "./LibraosAccountCard";
import { useLibraosSignOut } from "./useLibraosSignOut";

/** Settings → Account: who Next is signed in to LibraOS as, credits and plan, and signing out. */
export function AccountSettings() {
  const environmentId = useGatewayEnvironment(undefined);
  const { canSignOut, signOut } = useLibraosSignOut();
  return (
    <SettingsPageContainer>
      <LibraosAccountCard environmentId={environmentId} />
      {canSignOut ? (
        <div>
          <Button size="sm" variant="outline" onClick={() => void signOut()}>
            <T>Sign out</T>
          </Button>
        </div>
      ) : null}
    </SettingsPageContainer>
  );
}

import { useGatewayEnvironment } from "../../lib/libraosGatewayState";
import { SettingsPageContainer } from "../settings/settingsLayout";
import { LibraosAccountCard } from "./LibraosAccountCard";

/** Settings → Account: who Next is signed in to LibraOS as, with credits and plan. */
export function AccountSettings() {
  const environmentId = useGatewayEnvironment(undefined);
  return (
    <SettingsPageContainer>
      <LibraosAccountCard environmentId={environmentId} />
    </SettingsPageContainer>
  );
}

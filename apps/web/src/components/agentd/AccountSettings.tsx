import { useGatewayEnvironment } from "../../lib/libraosGatewayState";
import { SettingsPageContainer } from "../settings/settingsLayout";
import { LibraosAccountCard } from "./LibraosAccountCard";
import { LibraosSignInGate } from "./LibraosSignIn";

/** Settings → Account: who Next is signed in to LibraOS as, with credits and plan. */
export function AccountSettings() {
  const environmentId = useGatewayEnvironment(undefined);
  return (
    <SettingsPageContainer>
      <LibraosSignInGate environmentId={environmentId}>
        <LibraosAccountCard environmentId={environmentId} />
      </LibraosSignInGate>
    </SettingsPageContainer>
  );
}

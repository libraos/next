import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { settleAsyncResult } from "@t3tools/client-runtime/state/runtime";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { Linking } from "react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { runtime } from "../../../lib/runtime";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../state/preferences";
import { useAtomCommand } from "../../../state/use-atom-command";
import { supportsAgentAwarenessPush } from "../../agent-awareness/capabilities";
import { requestAgentNotificationPermission } from "../../agent-awareness/notificationPermissions";
import {
  agentAwarenessNotificationsReady,
  refreshAgentAwarenessRegistration,
  subscribeAgentAwarenessRegistrationStatus,
  updateAgentAwarenessRegistrationPreferences,
} from "../../agent-awareness/remoteRegistration";
import { SettingsSection } from "../../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../../settings/components/SettingsSwitchRow";
import { notificationStatusAtom } from "../../settings/SettingsNotificationsRouteScreen";

/**
 * Notifications from the account's computers. The phone's own settings decide whether the app may
 * notify; this turns that on and chooses how much a notification says.
 */
export function AccountNotifications() {
  const gt = useGT();
  const status = useAtomValue(notificationStatusAtom);
  const setStatus = useAtomSet(notificationStatusAtom);
  const registered = useSyncExternalStore(
    subscribeAgentAwarenessRegistrationStatus,
    agentAwarenessNotificationsReady,
    () => false,
  );
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const hideContent =
    AsyncResult.isSuccess(preferences) && preferences.value.hideNotificationContent === true;
  const available = supportsAgentAwarenessPush() && status !== "unsupported";

  const openSettings = (message: string) =>
    Dialog.alert(gt`Notifications`, message, [
      { text: gt`Cancel`, style: "cancel" },
      { text: gt`Open Settings`, onPress: () => void Linking.openSettings() },
    ]);

  const turnOn = async () => {
    const result = await settleAsyncResult(() =>
      runtime.runPromiseExit(
        requestAgentNotificationPermission.pipe(
          Effect.tap((permission) =>
            permission.type === "granted" ? refreshAgentAwarenessRegistration() : Effect.void,
          ),
        ),
      ),
    );
    if (result._tag === "Failure") {
      Dialog.alert(gt`Notifications`, gt`Could not ask for notification access. Try again.`);
      return;
    }
    if (result.value.type === "granted") {
      setStatus("enabled");
      if (!agentAwarenessNotificationsReady()) {
        Dialog.alert(
          gt`Notifications`,
          gt`Notification access is on, but this phone could not register with LibraOS yet. Notifications start once it does.`,
        );
      }
      return;
    }
    setStatus(result.value.type === "unsupported" ? "unsupported" : "disabled");
    if (result.value.type === "denied" && !result.value.canAskAgain) {
      openSettings(gt`Notifications are turned off for this app. Open Settings to allow them.`);
    }
  };

  const setHideContent = async (value: boolean) => {
    await savePreferences({ hideNotificationContent: value });
    await settleAsyncResult(() =>
      runtime.runPromiseExit(
        updateAgentAwarenessRegistrationPreferences({ hideNotificationContent: value }),
      ),
    );
  };

  return (
    <SettingsSection title={gt`Notifications`}>
      <SettingsSwitchRow
        icon="bell.badge"
        label={gt`Notify me about my agents`}
        subtitle={
          available
            ? gt`When an agent needs you, finishes or fails.`
            : gt`Not available on this phone.`
        }
        disabled={!available || status === "checking"}
        value={available && status === "enabled" && registered}
        onValueChange={(value) => {
          if (value) void turnOn();
          else openSettings(gt`To stop notifications, turn them off for this app in Settings.`);
        }}
      />
      <SettingsSwitchRow
        icon="eye.slash"
        label={gt`Hide names in notifications`}
        subtitle={gt`A notification says an agent needs you, without the thread or project name.`}
        disabled={!available || !AsyncResult.isSuccess(preferences)}
        value={hideContent}
        onValueChange={(value) => void setHideContent(value)}
      />
    </SettingsSection>
  );
}

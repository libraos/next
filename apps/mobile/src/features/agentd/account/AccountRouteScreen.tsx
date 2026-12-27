import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useNavigation } from "@react-navigation/native";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as WebBrowser from "expo-web-browser";
import { T, useGT, useMessages, Var } from "gt-react-native";
import { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ScreenScrollView as ScrollView } from "../../../components/ui/ScreenScrollView";
import { useSavedRemoteConnections } from "../../../state/use-remote-environment-registry";
import { useAtomCommand } from "../../../state/use-atom-command";
import { SettingsRow } from "../../settings/components/SettingsRow";
import { SettingsScreen } from "../../settings/components/SettingsScreen";
import { SettingsSection } from "../../settings/components/SettingsSection";
import { AccountNotifications } from "./AccountNotifications";
import { consoleAccountStateAtom } from "./consoleAccount";
import {
  accountComputersAtom,
  cancelConsoleSignIn,
  refreshAccountComputers,
  signOutOfConsole,
  startConsoleSignIn,
} from "./consoleAccountCommands";

const NO_COMPUTERS: ReadonlyArray<never> = [];

/**
 * The person's LibraOS account on this phone. Signed in, every computer they turned remote access
 * on for is added to the app once it is online; the ones that cannot be opened yet are listed here
 * with what to do about it.
 */
export function SettingsAccountRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const account = useAtomValue(consoleAccountStateAtom);
  const listed = AsyncResult.getOrElse(useAtomValue(accountComputersAtom), () => NO_COMPUTERS);
  const { savedConnectionsById } = useSavedRemoteConnections();
  const signIn = useAtomCommand(startConsoleSignIn, { reportFailure: false });
  const cancel = useAtomCommand(cancelConsoleSignIn, { reportFailure: false });
  const signOut = useAtomCommand(signOutOfConsole, { reportFailure: false });
  const refresh = useAtomCommand(refreshAccountComputers, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signedIn = account._tag === "SignedIn";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the in-app browser, which lives outside React, once the Console approved the sign-in
  useEffect(() => {
    if (signedIn && Platform.OS === "ios") void WebBrowser.dismissBrowser().catch(() => {});
  }, [signedIn]);

  const open = (url: string) => void WebBrowser.openBrowserAsync(url).catch(() => {});

  const start = async () => {
    setBusy(true);
    setError(null);
    const started = await signIn(undefined);
    setBusy(false);
    if (started._tag === "Failure") {
      setError(
        thrownErrorMessage(squashAtomCommandFailure(started), m) || gt`Could not reach LibraOS.`,
      );
      return;
    }
    open(started.value.verificationUriComplete);
  };

  const ended =
    account._tag !== "SignedOut"
      ? null
      : account.ended === "expired"
        ? gt`The sign-in code ran out. Start again.`
        : account.ended === "denied"
          ? gt`The sign-in was not approved.`
          : account.ended === "revoked"
            ? gt`This device was signed out of your LibraOS account. Sign in again.`
            : account.ended === "failed"
              ? gt`LibraOS could not finish the sign-in. Try again.`
              : null;
  const notHere = listed.filter((computer) => !(computer.environmentId in savedConnectionsById));

  return (
    <SettingsScreen title={gt`LibraOS account`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {account._tag === "SignedOut" ? (
          <View className="gap-4">
            <Text className="px-2 text-base text-foreground-muted">
              <T>
                Sign in and every computer where you turned on remote access appears in this app,
                ready to open. No code to scan.
              </T>
            </Text>
            <Button
              label={gt`Sign in to LibraOS`}
              loading={busy}
              disabled={busy}
              fullWidth
              onPress={() => void start()}
            />
            {(error ?? ended) === null ? null : (
              <Text accessibilityRole="alert" className="px-2 text-sm text-danger-foreground">
                {error ?? ended}
              </Text>
            )}
          </View>
        ) : account._tag === "SigningIn" ? (
          <View className="gap-4">
            <Text className="px-2 text-base text-foreground">
              <T>
                Approve the sign-in in your browser. Check that the page shows{" "}
                <Text className="font-mono font-t3-bold">
                  <Var>{account.code.userCode}</Var>
                </Text>
                .
              </T>
            </Text>
            <Button
              label={gt`Open LibraOS again`}
              fullWidth
              onPress={() => open(account.code.verificationUriComplete)}
            />
            <Button
              label={gt`Cancel`}
              tone="text"
              fullWidth
              onPress={() => void cancel(undefined)}
            />
          </View>
        ) : (
          <>
            <SettingsSection title={gt`Signed in`}>
              <SettingsRow icon="person.crop.circle" label={account.email} />
            </SettingsSection>
            <View className="gap-3">
              <SettingsSection title={gt`Your computers`}>
                {notHere.length === 0 ? (
                  <SettingsRow
                    icon="desktopcomputer"
                    label={gt`All your computers are in the app`}
                    valuePosition="below"
                    value={gt`A computer appears when you turn on remote access on it and it is online.`}
                  />
                ) : (
                  notHere.map((computer) => (
                    <SettingsRow
                      key={computer.environmentId}
                      icon="desktopcomputer"
                      label={computer.name}
                      valuePosition="below"
                      value={
                        computer.unavailableReason === "pending-approval"
                          ? gt`Waiting for approval. On that computer, open Settings, then Phone, and approve this device.`
                          : computer.unavailableReason === "offline"
                            ? gt`Offline. Open LibraOS Next on that computer.`
                            : computer.unavailableReason === undefined
                              ? gt`Connecting…`
                              : gt`LibraOS could not check this computer.`
                      }
                    />
                  ))
                )}
              </SettingsSection>
              {notHere.length === 0 ? null : (
                <Button
                  label={gt`Check again`}
                  tone="secondary"
                  onPress={() => void refresh(undefined)}
                />
              )}
            </View>
            <AccountNotifications />
            <View className="gap-3">
              <Button
                label={gt`Sign out`}
                tone="secondary"
                fullWidth
                loading={busy}
                disabled={busy}
                onPress={() => {
                  setBusy(true);
                  void signOut(undefined).then(() => setBusy(false));
                }}
              />
              <Button
                label={gt`Delete account`}
                tone="text"
                fullWidth
                onPress={() => navigation.navigate("SettingsDeleteAccount")}
              />
            </View>
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

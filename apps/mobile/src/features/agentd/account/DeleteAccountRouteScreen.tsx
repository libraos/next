import { useAtomValue } from "@effect/atom-react";
import type { AccountDeleteRefusal } from "@t3tools/client-runtime/account";
import { useNavigation } from "@react-navigation/native";
import { msg, T, useGT, useMessages, Var } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ScreenScrollView as ScrollView } from "../../../components/ui/ScreenScrollView";
import { useAtomCommand } from "../../../state/use-atom-command";
import { SettingsScreen } from "../../settings/components/SettingsScreen";
import { consoleAccountStateAtom } from "./consoleAccount";
import { deleteAccount, requestDeleteAccountCode } from "./consoleAccountCommands";

const REFUSALS: Record<AccountDeleteRefusal, string> = {
  "invalid-code": msg("That code did not match. Check the email and try again."),
  "code-expired": msg("That code ran out. Ask for a new one."),
  "team-owner": msg(
    "Your team still has members. Remove them in the LibraOS Console, then delete the account.",
  ),
  "rate-limited": msg("Too many tries. Wait a moment and try again."),
  unavailable: msg(
    "Deleting the account is not available here. Use the LibraOS Console in a browser.",
  ),
  unreachable: msg("Could not reach LibraOS. Check your connection and try again."),
  failed: msg("LibraOS could not do that. Try again."),
};

type Step =
  | { readonly at: "explain" }
  | { readonly at: "code" }
  | { readonly at: "done"; readonly restoreUntil: string | null };

/** Deleting the account: what it does, a code mailed to the person, then the deletion. */
export function SettingsDeleteAccountRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const account = useAtomValue(consoleAccountStateAtom);
  // The deletion signs this phone out; the screen keeps the address it started with.
  const [email] = useState(account._tag === "SignedIn" ? account.email : "");
  const requestCode = useAtomCommand(requestDeleteAccountCode, { reportFailure: false });
  const confirm = useAtomCommand(deleteAccount, { reportFailure: false });
  const [step, setStep] = useState<Step>({ at: "explain" });
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<AccountDeleteRefusal | null>(null);

  const sendCode = async () => {
    setBusy(true);
    setRefusal(null);
    const sent = await requestCode(undefined);
    setBusy(false);
    if (sent._tag !== "Success") return setRefusal("failed");
    if (sent.value._tag === "Refused") return setRefusal(sent.value.reason);
    setCode("");
    setStep({ at: "code" });
  };

  const submit = async () => {
    setBusy(true);
    setRefusal(null);
    const answer = await confirm(code);
    setBusy(false);
    if (answer._tag !== "Success") return setRefusal("failed");
    if (answer.value._tag === "Refused") return setRefusal(answer.value.reason);
    setStep({ at: "done", restoreUntil: answer.value.restoreUntil });
  };

  const problem =
    refusal === null ? null : (
      <Text accessibilityRole="alert" className="px-2 text-sm text-danger-foreground">
        {m(REFUSALS[refusal])}
      </Text>
    );

  return (
    <SettingsScreen title={gt`Delete account`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-4 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {step.at === "done" ? (
          <>
            <Text className="px-2 text-lg font-t3-bold text-foreground">
              {step.restoreUntil === null ? (
                <T>You left the team</T>
              ) : (
                <T>Your account is deleted</T>
              )}
            </Text>
            <Text className="px-2 text-base text-foreground-muted">
              {step.restoreUntil === null ? (
                <T>This phone is signed out. The team's account and its computers stay.</T>
              ) : (
                <T>
                  This phone is signed out. To get the account back, sign in to the LibraOS Console
                  in a browser before <Var>{new Date(step.restoreUntil).toLocaleDateString()}</Var>.
                  After that day your personal data is erased.
                </T>
              )}
            </Text>
            <Button label={gt`Done`} fullWidth onPress={() => navigation.goBack()} />
          </>
        ) : step.at === "explain" ? (
          <>
            <Text className="px-2 text-base text-foreground">
              <T>
                Deleting your LibraOS account signs out all your devices, takes your computers off
                remote access, revokes your keys and cancels any subscription without a refund.
              </T>
            </Text>
            <Text className="px-2 text-base text-foreground-muted">
              <T>
                For 30 days you can get the account back by signing in to the LibraOS Console. After
                that your personal data is erased. Your computers and the code on them are not
                touched.
              </T>
            </Text>
            <Text className="px-2 text-base text-foreground-muted">
              <T>
                To confirm, LibraOS mails a code to <Var>{email}</Var>.
              </T>
            </Text>
            <Button
              label={gt`Email me a code`}
              tone="danger"
              fullWidth
              loading={busy}
              disabled={busy || email === ""}
              onPress={() => void sendCode()}
            />
            {problem}
          </>
        ) : (
          <>
            <Text className="px-2 text-base text-foreground">
              <T>
                Enter the six-digit code LibraOS mailed to <Var>{email}</Var>.
              </T>
            </Text>
            <View className="rounded-xl bg-card px-4">
              <AppTextInput
                accessibilityLabel={gt`Code from the email`}
                value={code}
                onChangeText={(value) => {
                  setCode(value.replace(/\D/g, "").slice(0, 6));
                  setRefusal(null);
                }}
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                autoFocus
                placeholder="000000"
                className="min-h-[48px] border-0 bg-transparent p-0 text-lg tracking-widest"
              />
            </View>
            <Button
              label={gt`Delete my account`}
              tone="danger"
              fullWidth
              loading={busy}
              disabled={busy || code.length !== 6}
              onPress={() => void submit()}
            />
            <Button
              label={gt`Send a new code`}
              tone="text"
              fullWidth
              disabled={busy}
              onPress={() => void sendCode()}
            />
            {problem}
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

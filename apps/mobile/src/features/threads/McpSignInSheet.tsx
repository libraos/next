import type { EnvironmentId, ProviderThreadId, ThreadId } from "@t3tools/contracts";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isMcpAuthorizationAddress,
  mcpSignInCopy,
  mcpSignInFailure,
} from "@t3tools/client-runtime/state/threads";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import * as Haptics from "expo-haptics";
import { T, useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Sheet } from "../../components/ui/Sheet";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

export interface McpSignInTarget {
  readonly threadId: ThreadId;
  readonly providerThreadId: ProviderThreadId;
  readonly server: string;
}

const quiet = { reportFailure: false, reportDefect: false };

export function McpSignInSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly target: McpSignInTarget;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const { environmentId, target } = props;
  const { server } = target;
  const start = useAtomCommand(threadEnvironment.mcpSignInStart, quiet);
  const complete = useAtomCommand(threadEnvironment.mcpSignInComplete, quiet);
  const watch = useAtomCommand(threadEnvironment.watchMcpSignIn, quiet);
  const [url, setUrl] = useState<string | null>(null);
  const [callbackUrl, setCallbackUrl] = useState("");
  const [busy, setBusy] = useState<"starting" | "finishing" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const attempt = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release the sign-in watch if navigation removes the sheet
  useEffect(() => () => attempt.current?.abort(), []);

  const close = () => {
    attempt.current?.abort();
    props.onClose();
  };
  const signedIn = () => {
    AccessibilityInfo.announceForAccessibility(gt`Signed in to ${{ server }}`);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    close();
  };
  const fail = (result: AtomCommandResult<unknown, unknown> & { readonly _tag: "Failure" }) => {
    if (isAtomCommandInterrupted(result)) return;
    setError(errorDisplayMessage(squashAtomCommandFailure(result), m) ?? m(mcpSignInCopy.failed));
  };
  const openOrCopyPage = async (page: string, action: "open" | "copy", signal: AbortSignal) => {
    if (action === "copy") {
      copyTextWithHaptic(page);
    } else if (!(await tryOpenExternalUrl(page, "provider-auth")) && !signal.aborted) {
      setError(gt`Could not open the sign-in page.`);
    }
  };
  const openOrCopy = async (action: "open" | "copy", retry = false) => {
    if (busy !== null) return;
    setError(null);
    if (url !== null && attempt.current !== null && !retry) {
      await openOrCopyPage(url, action, attempt.current.signal);
      return;
    }
    attempt.current?.abort();
    const { signal } = (attempt.current = new AbortController());
    setEnded(false);
    setBusy("starting");
    setUrl(null);
    setCallbackUrl("");
    const result = await start({ environmentId, input: target });
    if (signal.aborted) return;
    setBusy(null);
    if (result._tag === "Failure") {
      setEnded(true);
      fail(result);
      return;
    }
    const { authorizationUrl: page, attemptId } = result.value;
    if (page === null) {
      signedIn();
      return;
    }
    setUrl(page);
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(m(mcpSignInCopy.waiting));
    void openOrCopyPage(page, action, signal);
    if (attemptId === undefined) return;
    const terminal = await watch(
      { environmentId, input: { attemptId }, thread: target },
      { signal },
    );
    if (signal.aborted || terminal._tag !== "Success" || terminal.value === undefined) return;
    if (terminal.value.state === "signed-in") {
      signedIn();
      return;
    }
    attempt.current?.abort();
    setUrl(null);
    setCallbackUrl("");
    setBusy(null);
    setError(m(mcpSignInFailure(terminal.value)));
    setEnded(true);
  };
  const finish = async () => {
    const pasted = callbackUrl.trim();
    if (busy !== null || pasted.length === 0 || url === null) return;
    if (isMcpAuthorizationAddress(pasted, url)) {
      setError(m(mcpSignInCopy.authorizationAddress));
      return;
    }
    const signal = attempt.current?.signal;
    setBusy("finishing");
    setError(null);
    const result = await complete({
      environmentId,
      input: { ...target, callbackUrl: pasted },
    });
    if (signal?.aborted) return;
    setBusy(null);
    if (result._tag === "Success") signedIn();
    else fail(result);
  };

  return (
    <Sheet title={gt`Sign in to ${{ server }}`} onClose={close}>
      <ScrollView
        className="flex-1 bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-4 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        keyboardShouldPersistTaps="handled"
      >
        {!ended && (
          <>
            <Text className="font-sans text-sm leading-5 text-foreground-muted">
              {m(mcpSignInCopy.instructions)}
            </Text>
            <View className="gap-2">
              <Button
                label={gt`Open sign-in page`}
                icon="globe"
                tone="secondary"
                disabled={busy !== null}
                onPress={() => void openOrCopy("open")}
                fullWidth
              />
              <Button
                label={gt`Copy link`}
                tone="secondary"
                disabled={busy !== null}
                onPress={() => void openOrCopy("copy")}
                fullWidth
              />
            </View>
            <View className="gap-2">
              <Text className="font-sans text-sm text-foreground">
                {m(mcpSignInCopy.callbackLabel)}
              </Text>
              <TextInput
                accessibilityLabel={m(mcpSignInCopy.callbackLabel)}
                placeholder="http://127.0.0.1:…/callback"
                value={callbackUrl}
                onChangeText={(text) => {
                  setCallbackUrl(text);
                  setError(null);
                }}
                editable={busy === null && url !== null}
                maxLength={16_384}
                autoCorrect={false}
                autoCapitalize="none"
                keyboardType="url"
                spellCheck={false}
                returnKeyType="done"
                onSubmitEditing={() => void finish()}
              />
            </View>
            <Text
              accessibilityLiveRegion="polite"
              className="font-sans text-sm text-foreground-muted"
            >
              {busy === "starting" ? (
                <T>Starting the sign-in…</T>
              ) : busy === "finishing" ? (
                m(mcpSignInCopy.finishing)
              ) : url !== null ? (
                m(mcpSignInCopy.waiting)
              ) : null}
            </Text>
            <Button
              label={gt`Finish sign-in`}
              tone="primary"
              disabled={busy !== null || url === null || callbackUrl.trim().length === 0}
              onPress={() => void finish()}
              fullWidth
            />
            {(url !== null || busy === "starting") && (
              <Text className="font-sans text-sm text-foreground-muted">
                {m(mcpSignInCopy.continuing)}
              </Text>
            )}
          </>
        )}
        {error !== null && (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            className="font-sans text-sm text-danger-foreground"
          >
            {error}
          </Text>
        )}
        {(ended || error !== null) && (
          <Button
            label={gt`Try again`}
            tone={ended ? "primary" : "secondary"}
            disabled={busy !== null}
            onPress={() => void openOrCopy("open", true)}
            fullWidth
          />
        )}
        <Button label={gt`Close`} tone="secondary" onPress={close} fullWidth />
      </ScrollView>
    </Sheet>
  );
}

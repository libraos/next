import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type {
  EnvironmentId,
  ProjectId,
  ProviderThreadId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { writeAgentMcpServerOff } from "@t3tools/client-runtime/state/server";
import { isT3McpServer } from "@t3tools/shared/agentTools";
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
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

export type McpSignInTarget =
  | {
      readonly threadId: ThreadId;
      readonly providerThreadId: ProviderThreadId;
      readonly server: string;
    }
  /** A server of the environment's or a project's, signed in from Settings → Tools; T3 keeps it. */
  | { readonly gateway: true; readonly server: string; readonly projectId?: ProjectId };

<<<<<<< HEAD
const quiet = { reportFailure: false, reportDefect: false };

=======
/**
 * Signs an agent's MCP server in from the notice that says it needs one, or one of the
 * environment's servers from Settings → Tools. The user approves in a browser, then pastes back
 * the address it lands on, which is often a localhost page on another machine.
 */
>>>>>>> upstream/main
export function McpSignInSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly target: McpSignInTarget;
  readonly onShown?: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const { environmentId, target } = props;
  const { server } = target;
  const watch = useAtomCommand(threadEnvironment.watchMcpSignIn, quiet);
  const start = useAtomCommand(threadEnvironment.mcpSignInStart, {
    label: "start MCP sign-in",
    reportFailure: false,
    reportDefect: false,
  });
  const complete = useAtomCommand(threadEnvironment.mcpSignInComplete, {
    label: "finish MCP sign-in",
    reportFailure: false,
    reportDefect: false,
  });
  const startGateway = useAtomCommand(serverEnvironment.mcpGatewaySignInStart, {
    label: "start MCP sign-in",
    reportFailure: false,
    reportDefect: false,
  });
  const completeGateway = useAtomCommand(serverEnvironment.mcpGatewaySignInComplete, {
    label: "finish MCP sign-in",
    reportFailure: false,
    reportDefect: false,
  });
  const target = props.target;
  const gateway = "gateway" in target;
  const gatewayInput = {
    server,
    ...(gateway && target.projectId !== undefined ? { projectId: target.projectId } : {}),
  };
  const canDismiss = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(props.environmentId));
  const dismissedServers = settings?.dismissedMcpSignIns;
  // A server T3 gives agents is switched in Settings; the agent's own one is turned off.
  // Codex config overrides split keys on every dot, so a dotted name cannot be turned off there.
  const ownServer =
    !gateway && settings != null && !isT3McpServer(settings, server) && !server.includes(".");
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "stop MCP sign-in notices",
    reportFailure: false,
    reportDefect: false,
  });
  const [url, setUrl] = useState<string | null>(null);
  const [callbackUrl, setCallbackUrl] = useState("");
  const [busy, setBusy] = useState<"starting" | "finishing" | "updating" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const attempt = useRef<AbortController | null>(null);
  const closed = useRef(false);
<<<<<<< HEAD
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- aborts the pending connector sign-in request when the sheet unmounts
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      attempt.current?.abort();
    };
  }, []);

  const close = () => {
    closed.current = true;
    attempt.current?.abort();
    props.onClose();
=======
  const [open, setOpen] = useState(true);
  const close = () => {
    closed.current = true;
    setOpen(false);
>>>>>>> upstream/main
  };
  const signedIn = () => {
    AccessibilityInfo.announceForAccessibility(gt`Signed in to ${{ server }}`);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    close();
  };
<<<<<<< HEAD
  const fail = (result: AtomCommandResult<unknown, unknown> & { readonly _tag: "Failure" }) => {
    if (isAtomCommandInterrupted(result)) return;
    setError(errorDisplayMessage(squashAtomCommandFailure(result), m) ?? m(mcpSignInCopy.failed));
  };
  const openOrCopyPage = async (page: string, action: "open" | "copy", signal: AbortSignal) => {
    if (action === "copy") {
      copyTextWithHaptic(page);
    } else if (!(await tryOpenExternalUrl(page, "provider-auth")) && !signal.aborted) {
=======
  const openSignInPage = async () => {
    setBusy(true);
    setError(null);
    let page = url;
    if (page === null) {
      const result = gateway
        ? await startGateway({ environmentId: props.environmentId, input: gatewayInput })
        : await start({ environmentId: props.environmentId, input: target });
      if (closed.current) return;
      if (result._tag === "Failure") {
        setBusy(false);
        failed(result);
        return;
      }
      if (result.value.authorizationUrl === null) {
        setBusy(false);
        signedIn();
        return;
      }
      page = result.value.authorizationUrl;
      setUrl(page);
    }
    setBusy(false);
    if (!(await tryOpenExternalUrl(page, "provider-auth"))) {
>>>>>>> upstream/main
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
<<<<<<< HEAD
    const result = await complete({
      environmentId,
      input: { ...target, callbackUrl: pasted },
    });
    if (signal?.aborted) return;
    setBusy(null);
=======
    const result = gateway
      ? await completeGateway({
          environmentId: props.environmentId,
          input: { ...gatewayInput, callbackUrl: pasted },
        })
      : await complete({
          environmentId: props.environmentId,
          input: { ...target, callbackUrl: pasted },
        });
    if (closed.current) return;
    setBusy(false);
>>>>>>> upstream/main
    if (result._tag === "Success") signedIn();
    else fail(result);
  };

  return (
    <Sheet
      title={gt`Sign in to ${{ server }}`}
      open={open}
      onShown={props.onShown}
      onClose={() => {
        closed.current = true;
        props.onClose();
      }}
    >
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
        {canDismiss && settings != null && ownServer ? (
          <Button
            label={gt`Turn off`}
            accessibilityLabel={gt`Turn off ${{ server }} for agents in LibraOS Next`}
            tone="secondary"
            disabled={busy !== null}
            onPress={async () => {
              setBusy("updating");
              setError(null);
              const result = await writeAgentMcpServerOff(
                props.environmentId,
                settings.disabledAgentMcpServers,
                { server, off: true },
                (disabledAgentMcpServers) =>
                  updateSettings({
                    environmentId: props.environmentId,
                    input: { patch: { disabledAgentMcpServers } },
                  }),
              );
              if (closed.current) return;
              setBusy(null);
              if (result._tag === "Success") close();
              else fail(result);
            }}
            fullWidth
          />
        ) : !gateway &&
          canDismiss &&
          dismissedServers !== undefined &&
          !dismissedServers.includes(server) ? (
          <Button
            label={gt`Don't ask again`}
            tone="secondary"
            disabled={busy !== null}
            onPress={async () => {
              setBusy("updating");
              setError(null);
              const result = await updateSettings({
                environmentId: props.environmentId,
                input: { patch: { dismissedMcpSignIns: [...dismissedServers, server] } },
              });
              if (closed.current) return;
              setBusy(null);
              if (result._tag === "Success") close();
              else fail(result);
            }}
            fullWidth
          />
        ) : null}
        <Button label={gt`Cancel`} tone="secondary" onPress={close} fullWidth />
      </ScrollView>
    </Sheet>
  );
}

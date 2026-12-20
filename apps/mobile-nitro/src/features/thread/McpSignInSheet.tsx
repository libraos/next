import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isMcpAuthorizationAddress,
  mcpSignInCopy,
  mcpSignInFailure,
} from "@t3tools/client-runtime/state/threads";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  OrchestrationV2TurnItem,
  ProviderThreadId,
  ThreadId,
} from "@t3tools/contracts";
import { T3UIKit } from "app-t3uikit";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-i18n";
import { Atom } from "effect/reactivity";
import { useEffect, useRef, useState } from "react";
import { renderRoot, Text, TextInput, ViewController } from "nitro-ui-renderer";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { copyText, t3Platform } from "../../platform/native.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { threadEnvironment } from "../../state/threads.ts";
import { Button } from "../../ui/Button.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { impactHaptic } from "../../ui/uikit.ts";
import { RequestError } from "./RequestCards.tsx";

interface McpSignInTarget {
  readonly threadId: ThreadId;
  readonly providerThreadId: ProviderThreadId;
  readonly server: string;
}

const NOT_SIGNED_IN = Atom.make(false);

/**
 * apps/mobile's sign-in notice row: a system notice naming an MCP server that needs a sign-in
 * opens the sign-in sheet, until the server is signed in. Null for any other row.
 */
export function useMcpSignIn(environmentId: EnvironmentId, item: OrchestrationV2TurnItem) {
  const canSignIn = useAtomValue(threadEnvironment.mcpSignInStart.permissionAtom(environmentId));
  const notice = item.type === "system_notice" && item.mcpSignIn !== undefined ? item : null;
  const signedIn = useAtomValue(
    notice === null || notice.mcpSignIn === undefined
      ? NOT_SIGNED_IN
      : threadEnvironment.mcpSignedInAtom(environmentId, {
          threadId: notice.threadId,
          server: notice.mcpSignIn.server,
          noticeAt: DateTime.toEpochMillis(notice.updatedAt),
        }),
  );
  if (!canSignIn || notice?.mcpSignIn === undefined || notice.providerThreadId === null) {
    return null;
  }
  const target: McpSignInTarget = {
    threadId: notice.threadId,
    providerThreadId: notice.providerThreadId,
    server: notice.mcpSignIn.server,
  };
  return { signedIn, open: () => openMcpSignInSheet({ environmentId, target }) };
}

type SheetTarget = { readonly environmentId: EnvironmentId; readonly target: McpSignInTarget };

// One native sheet, reused; `session` keeps a result that lands after a close from acting.
const sheetTargetAtom = Atom.make<(SheetTarget & { readonly session: number }) | null>(null).pipe(
  Atom.keepAlive,
);
let sheet: ViewController | undefined;
let native: T3UIKit | undefined;
let sessions = 0;
const uikit = () => (native ??= new T3UIKit());

function openMcpSignInSheet(target: SheetTarget) {
  const session = ++sessions;
  appAtomRegistry.set(sheetTargetAtom, { ...target, session });
  if (sheet === undefined) {
    sheet = new ViewController();
    renderRoot(
      <RegistryContext.Provider value={appAtomRegistry}>
        <SheetContent />
      </RegistryContext.Provider>,
      sheet,
    );
  }
  uikit().presentSheet(
    sheet,
    mNow(msg`Sign in to ${{ server: target.target.server }}`),
    "",
    () => {},
    () => {
      if (isOpen(session)) appAtomRegistry.set(sheetTargetAtom, null);
    },
  );
}

const isOpen = (session: number) => appAtomRegistry.get(sheetTargetAtom)?.session === session;

function SheetContent() {
  const target = useAtomValue(sheetTargetAtom);
  return target === null ? null : (
    <McpSignIn
      key={target.session}
      environmentId={target.environmentId}
      target={target.target}
      session={target.session}
    />
  );
}

const quiet = { reportFailure: false, reportDefect: false } as const;

function McpSignIn(props: {
  readonly environmentId: EnvironmentId;
  readonly target: McpSignInTarget;
  readonly session: number;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { environmentId, target } = props;
  const [url, setUrl] = useState<string | null>(null);
  const callbackUrl = useRef("");
  const [hasCallback, setHasCallback] = useState(false);
  const [busy, setBusy] = useState<"starting" | "finishing" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const attempt = useRef<AbortController | null>(null);
  useEffect(() => () => attempt.current?.abort(), []);

  const closed = () => !isOpen(props.session);
  const close = () => {
    if (closed()) return;
    attempt.current?.abort();
    appAtomRegistry.set(sheetTargetAtom, null);
    uikit().dismissSheet();
  };
  const signedIn = () => {
    t3Platform().announceAccessibility(mNow(msg`Signed in to ${{ server: target.server }}`));
    impactHaptic();
    close();
  };
  const fail = (result: AtomCommandResult<unknown, unknown> & { readonly _tag: "Failure" }) => {
    if (isAtomCommandInterrupted(result)) return;
    setError(
      errorDisplayMessage(squashAtomCommandFailure(result), mNow) ?? mNow(mcpSignInCopy.failed),
    );
  };
  const openOrCopyPage = async (page: string, action: "open" | "copy", signal: AbortSignal) => {
    if (action === "copy") {
      copyText(page);
    } else if (!(await t3Platform().openURL(page)) && !closed() && !signal.aborted) {
      setError(mNow(msg("Could not open the sign-in page.")));
    }
  };
  const openOrCopy = async (action: "open" | "copy", retry = false) => {
    if (busy !== null || closed()) return;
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
    callbackUrl.current = "";
    setHasCallback(false);
    const result = await runAtomCommand(
      appAtomRegistry,
      threadEnvironment.mcpSignInStart,
      { environmentId, input: target },
      quiet,
    );
    if (closed() || signal.aborted) return;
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
    t3Platform().announceAccessibility(mNow(mcpSignInCopy.waiting));
    void openOrCopyPage(page, action, signal);
    if (attemptId === undefined) return;
    const terminal = await runAtomCommand(
      appAtomRegistry,
      threadEnvironment.watchMcpSignIn,
      { environmentId, input: { attemptId }, thread: target },
      { ...quiet, signal },
    );
    if (closed() || signal.aborted || terminal._tag !== "Success" || terminal.value === undefined)
      return;
    if (terminal.value.state === "signed-in") {
      signedIn();
      return;
    }
    attempt.current?.abort();
    setUrl(null);
    setHasCallback(false);
    callbackUrl.current = "";
    setBusy(null);
    setError(mNow(mcpSignInFailure(terminal.value)));
    setEnded(true);
  };
  const finish = async () => {
    const pasted = callbackUrl.current.trim();
    if (busy !== null || pasted.length === 0 || url === null) return;
    if (isMcpAuthorizationAddress(pasted, url)) {
      setError(mNow(mcpSignInCopy.authorizationAddress));
      return;
    }
    const signal = attempt.current?.signal;
    setBusy("finishing");
    setError(null);
    const result = await runAtomCommand(
      appAtomRegistry,
      threadEnvironment.mcpSignInComplete,
      { environmentId, input: { ...target, callbackUrl: pasted } },
      quiet,
    );
    if (closed() || signal?.aborted) return;
    setBusy(null);
    if (result._tag === "Success") signedIn();
    else fail(result);
  };

  return (
    <ScrollPage
      gap={16}
      paddingTop={20}
      paddingBottom={20}
      paddingHorizontal={20}
      background={theme.sheet}
    >
      {!ended && (
        <>
          <Text fontSize={14} lineHeight={20} color={theme.muted}>
            {m(mcpSignInCopy.instructions)}
          </Text>
          <Button
            label={m(msg("Open sign-in page"))}
            icon="globe"
            tone="secondary"
            fullWidth
            disabled={busy !== null}
            onPress={() => void openOrCopy("open")}
          />
          <Button
            label={m(msg("Copy link"))}
            tone="secondary"
            fullWidth
            disabled={busy !== null}
            onPress={() => void openOrCopy("copy")}
          />
          <Text fontSize={14} lineHeight={20}>
            {m(mcpSignInCopy.callbackLabel)}
          </Text>
          <TextInput
            key={url === null ? "new" : "callback"}
            placeholder={m(mcpSignInCopy.callbackLabel)}
            onBeforeTextChange={(edit) =>
              busy === null && url !== null && edit.proposedText.length <= 16_384
                ? edit.proposedText
                : edit.text
            }
            onTextChanged={({ text }) => {
              callbackUrl.current = text;
              setHasCallback(text.trim().length > 0);
              setError(null);
            }}
            layout={{ height: 48, paddingLeft: 14, paddingRight: 14, borderWidth: 1 }}
            style={{
              background: theme.inputBackground,
              cornerRadius: 16,
              borderColor: theme.inputBorder,
            }}
          />
          {(busy !== null || url !== null) && (
            <Text fontSize={14} lineHeight={20} color={theme.muted}>
              {busy === "starting"
                ? m(msg("Starting the sign-in…"))
                : m(busy === "finishing" ? mcpSignInCopy.finishing : mcpSignInCopy.waiting)}
            </Text>
          )}
          <Button
            label={m(msg("Finish sign-in"))}
            tone="primary"
            fullWidth
            disabled={busy !== null || url === null || !hasCallback}
            onPress={() => void finish()}
          />
          {(url !== null || busy === "starting") && (
            <Text fontSize={12} lineHeight={18} color={theme.muted}>
              {m(mcpSignInCopy.continuing)}
            </Text>
          )}
        </>
      )}
      <RequestError message={error} />
      {(ended || error !== null) && (
        <Button
          label={m(msg("Try again"))}
          tone={ended ? "primary" : "secondary"}
          fullWidth
          disabled={busy !== null}
          onPress={() => void openOrCopy("open", true)}
        />
      )}
      <Button label={m(msg("Close"))} tone="secondary" fullWidth onPress={close} />
    </ScrollPage>
  );
}

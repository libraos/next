import {
  isMcpAuthorizationAddress,
  mcpSignInCopy,
  mcpSignInFailure,
} from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT, useMessages } from "gt-react";
import { CheckIcon, ChevronDownIcon, ClockIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { isWebUrl } from "../../browser/webUrl";
import { browserClientOs } from "../../connection/clientMetadata";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { ensureLocalApi } from "../../localApi";
import { clientHostEnvironmentAtom } from "../../state/clientHostEnvironment";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";

type McpSignInStep<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly message: string };

type StartedSignIn = {
  readonly authorizationUrl: string | null;
  readonly attemptId?: string;
  readonly listening?: boolean;
};

type SignIn =
  | { readonly phase: "starting" }
  | { readonly phase: "ready" | "finishing"; readonly url: string; readonly listening: boolean }
  | { readonly phase: "ended"; readonly message: string; readonly detail?: string };

type SignInOptions = {
  readonly environmentId: EnvironmentId;
  readonly server: string;
  readonly threadId?: ThreadId;
  readonly openOnStart?: boolean;
  readonly start: () => Promise<McpSignInStep<StartedSignIn>>;
  readonly complete: (callbackUrl: string) => Promise<McpSignInStep<unknown>>;
  readonly onSignedIn?: () => void;
};

export function useMcpSignInDialog(currentOptions: SignInOptions | null) {
  const [activeOptions, setActiveOptions] = useState<SignInOptions | null>(null);
  const options = activeOptions ?? currentOptions;
  const { environmentId, server = "" } = options ?? {};
  const gt = useGT();
  const m = useMessages();
  const formId = useId();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const local = useAtomValue(clientHostEnvironmentAtom(environmentId ?? null));
  const touch = useMediaQuery("(pointer: coarse)");
  const clientOs = browserClientOs(navigator);
  const phone = touch || clientOs === "iOS" || clientOs === "Android";
  const watch = useAtomCommand(threadEnvironment.watchMcpSignIn, {
    reportFailure: false,
    reportDefect: false,
  });
  const [signIn, setSignIn] = useState<SignIn | null>(null);
  const [callbackUrl, setCallbackUrl] = useState("");
  const [pasteOpen, setPasteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currentAttempt = useRef<AbortController | null>(null);
  const startingTab = useRef<Window | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stop watching and release any reserved tab when the dialog unmounts
  useEffect(() => {
    return () => {
      currentAttempt.current?.abort();
      startingTab.current?.close();
    };
  }, []);

  const close = () => {
    currentAttempt.current?.abort();
    currentAttempt.current = null;
    startingTab.current?.close();
    startingTab.current = null;
    setSignIn(null);
    setActiveOptions(null);
    setCallbackUrl("");
  };
  const done = () => {
    close();
    toastManager.add({ type: "success", title: gt`Signed in to ${{ server }}` });
    options?.onSignedIn?.();
  };
  const openPage = async (url: string, signal: AbortSignal | undefined) => {
    try {
      await ensureLocalApi().shell.openExternal(url);
    } catch {
      if (!signal?.aborted) setError(gt`Could not open the sign-in page.`);
    }
  };
  const begin = async () => {
    if (options === null) return;
    const { environmentId, server, threadId } = options;
    setActiveOptions(options);
    currentAttempt.current?.abort();
    const controller = new AbortController();
    currentAttempt.current = controller;
    const { signal } = controller;
    const desktop = window.desktopBridge !== undefined;
    startingTab.current?.close();
    // Reserve a tab before browsers block opens after the sign-in RPC.
    const tab = options.openOnStart && !desktop ? window.open("about:blank", "_blank") : null;
    if (tab !== null) tab.opener = null;
    startingTab.current = tab;
    setSignIn({ phase: "starting" });
    setCallbackUrl("");
    setPasteOpen(false);
    setError(null);

    const result = await options.start();
    if (signal.aborted) return;
    startingTab.current = null;
    if (!result.ok) {
      tab?.close();
      setSignIn({ phase: "ended", message: result.message });
      return;
    }
    const { authorizationUrl: url, attemptId, listening } = result.value;
    if (url === null) {
      tab?.close();
      done();
      return;
    }
    if (!isWebUrl(url)) {
      tab?.close();
      setSignIn({ phase: "ended", message: gt`Could not open the sign-in page.` });
      return;
    }
    setSignIn({ phase: "ready", url, listening: listening === true && attemptId !== undefined });
    if (tab !== null && !tab.closed) tab.location.replace(url);
    else if (options.openOnStart && desktop) void openPage(url, signal);
    if (attemptId === undefined) return;

    const terminal = await watch(
      {
        environmentId,
        input: { attemptId },
        ...(threadId === undefined ? {} : { thread: { threadId, server } }),
      },
      { signal },
    );
    if (signal.aborted) return;
    const progress = terminal._tag === "Success" ? terminal.value : undefined;
    if (progress === undefined) {
      setSignIn((current) =>
        current?.phase === "ready" || current?.phase === "finishing"
          ? { ...current, listening: false }
          : current,
      );
      return;
    }
    if (progress.state === "signed-in") {
      done();
      return;
    }
    controller.abort();
    setError(null);
    setSignIn({
      phase: "ended",
      message: m(mcpSignInFailure(progress)),
      ...(progress.state === "failed" && progress.detail ? { detail: progress.detail } : {}),
    });
  };
  const finish = async () => {
    if (options === null || signIn?.phase !== "ready") return;
    const pasted = callbackUrl.trim();
    if (pasted.length === 0) return;
    if (isMcpAuthorizationAddress(pasted, signIn.url)) {
      setError(m(mcpSignInCopy.authorizationAddress));
      return;
    }
    const signal = currentAttempt.current?.signal;
    setSignIn({ ...signIn, phase: "finishing" });
    setError(null);
    const result = await options.complete(pasted);
    if (signal?.aborted) return;
    if (result.ok) {
      done();
      return;
    }
    setSignIn((current) =>
      current?.phase === "finishing" ? { ...current, phase: "ready" } : current,
    );
    setError(result.message);
  };

  const active = signIn?.phase === "ready" || signIn?.phase === "finishing" ? signIn : null;
  const automatic = active?.listening === true && local && !phone;
  const pasteVisible = active !== null && (!automatic || pasteOpen);
  const pasteForm = active && (
    <form
      id={formId}
      className="grid gap-3 py-1"
      onSubmit={(event) => {
        event.preventDefault();
        void finish();
      }}
    >
      <p id={`${formId}-instructions`} className="text-sm text-muted-foreground">
        {m(mcpSignInCopy.instructions)}
      </p>
      <label className="grid gap-1.5 text-sm">
        {m(mcpSignInCopy.callbackLabel)}
        <Input
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          aria-describedby={`${formId}-instructions`}
          value={callbackUrl}
          maxLength={16_384}
          disabled={active.phase === "finishing"}
          onChange={(event) => {
            setCallbackUrl(event.target.value);
            setError(null);
          }}
        />
      </label>
    </form>
  );

  const dialog = (
    <Dialog
      open={signIn !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt`Sign in to ${{ server }}`}</DialogTitle>
          {active !== null && (
            <DialogDescription>
              {automatic ? (
                <T>Approve access in your browser. This window closes when sign-in finishes.</T>
              ) : (
                <T>Approve access in your browser, then return here to finish.</T>
              )}
            </DialogDescription>
          )}
        </DialogHeader>
        <DialogPanel>
          <p
            role="status"
            className="flex items-center gap-2 text-sm text-muted-foreground empty:hidden"
          >
            {signIn?.phase === "starting" ? <T>Starting the sign-in…</T> : null}
            {active !== null && (
              <>
                <ClockIcon aria-hidden className="size-4 shrink-0" />
                {m(active.phase === "finishing" ? mcpSignInCopy.finishing : mcpSignInCopy.waiting)}
              </>
            )}
          </p>
          {active !== null && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant={pasteVisible ? "outline" : "default"}
                  size="sm"
                  onClick={() => void openPage(active.url, currentAttempt.current?.signal)}
                >
                  <ExternalLinkIcon aria-hidden />
                  <T>Open sign-in page</T>
                </Button>
                <Button variant="ghost" size="sm" onClick={() => copyToClipboard(active.url)}>
                  {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
                  <T>Copy link</T>
                </Button>
              </div>
              {automatic ? (
                <Collapsible open={pasteOpen} onOpenChange={setPasteOpen}>
                  <CollapsibleTrigger className="group inline-flex items-center gap-2 rounded-sm py-1 text-start text-sm text-foreground underline-offset-4 hover:underline">
                    <ChevronDownIcon
                      aria-hidden
                      className="size-4 shrink-0 -rotate-90 group-data-panel-open:rotate-0 rtl:rotate-90"
                    />
                    <T>Page didn’t open after approval?</T>
                  </CollapsibleTrigger>
                  <CollapsiblePanel animate={false}>{pasteForm}</CollapsiblePanel>
                </Collapsible>
              ) : (
                pasteForm
              )}
            </>
          )}
          {(active !== null || signIn?.phase === "starting") && (
            <p className="text-xs text-muted-foreground">{m(mcpSignInCopy.continuing)}</p>
          )}
          {signIn?.phase === "ended" ? (
            <div role="alert" className="space-y-1 text-sm text-destructive-foreground">
              <p className="font-medium">{signIn.message}</p>
              {signIn.detail && <p>{signIn.detail}</p>}
            </div>
          ) : error !== null ? (
            <p role="alert" className="text-sm text-destructive-foreground">
              {error}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" onClick={close}>
            <T>Close</T>
          </Button>
          {signIn?.phase === "ended" || (pasteVisible && error !== null) ? (
            <Button
              variant={signIn?.phase === "ended" ? "default" : "outline"}
              onClick={() => void begin()}
            >
              <T>Try again</T>
            </Button>
          ) : null}
          {pasteVisible && (
            <Button
              type="submit"
              form={formId}
              disabled={active.phase !== "ready" || callbackUrl.trim().length === 0}
            >
              <T>Finish sign-in</T>
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );

  return { begin, dialog };
}

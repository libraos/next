import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type {
  AgentdWorkspaceCredential,
  AgentdWorkspaceCredentialHere,
  AgentdWorkspaceCredentialInput,
  AgentdWorkspaceCredentialItem,
  EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { useEffect, useState, type ReactNode } from "react";

import { agentdEnvironment } from "../../lib/agentdState";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { WorkspaceError } from "./AgentdWorkspaceAccess";

type Item = AgentdWorkspaceCredentialItem;
type Answer = AgentdWorkspaceCredential;
const ITEMS = ["git-identity", "github-token", "model-key"] as const satisfies ReadonlyArray<Item>;

function answerOf(result: AtomCommandResult<Answer, unknown>, failed: string): Answer {
  return result._tag === "Success"
    ? result.value
    : { kind: "error", error: { code: "failed", message: failed } };
}

/** What's set inside a running workspace, and setting it: git identity, GitHub, a model key. */
export function AgentdWorkspaceCredentials({
  environmentId,
  name,
  onUpdated,
}: {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  /** An item was set, copied or cleared inside, as its check afterwards confirms. */
  readonly onUpdated?: ((item: Item) => void) | undefined;
}) {
  const gt = useGT();
  const run = useAtomCommand(agentdEnvironment.workspaceCredential, { reportFailure: false });
  const [answers, setAnswers] = useState<Partial<Record<Item, Answer>>>({});
  const [busy, setBusy] = useState<Partial<Record<Item, boolean>>>({});
  const [here, setHere] = useState<AgentdWorkspaceCredentialHere | null>(null);
  const [githubAccount, setGithubAccount] = useState<string | null>(null);
  const [gitName, setGitName] = useState<string | null>(null);
  const [gitEmail, setGitEmail] = useState<string | null>(null);
  const [modelKey, setModelKey] = useState("");
  const [githubToken, setGithubToken] = useState("");

  const failed = gt("LibraOS Engine didn’t finish the command.");

  async function call(
    item: Item,
    action: AgentdWorkspaceCredentialInput["action"],
    value?: string,
  ) {
    setBusy((now) => ({ ...now, [item]: true }));
    let answer = answerOf(
      await run({
        environmentId,
        input: { name, item, action, ...(value === undefined ? {} : { value }) },
      }),
      failed,
    );
    // A set or clear is confirmed by asking the workspace what is in place now.
    if (answer.kind === "state" && (answer.state === "set" || answer.state === "cleared"))
      answer = answerOf(
        await run({ environmentId, input: { name, item, action: "check" } }),
        failed,
      );
    show(item, answer);
    setBusy((now) => ({ ...now, [item]: false }));
    if (action !== "check" && answer.kind === "state") onUpdated?.(item);
  }

  function show(item: Item, answer: Answer) {
    if (answer.kind === "state" && answer.here !== null) {
      if (item === "git-identity") setHere(answer.here);
      if (item === "github-token") setGithubAccount(answer.here.githubAccount);
    }
    setAnswers((now) => ({ ...now, [item]: answer }));
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opening the panel asks the workspace, over SSH, what is set inside it.
  useEffect(() => {
    let open = true;
    for (const item of ITEMS)
      void run({ environmentId, input: { name, item, action: "check" } }).then((result) => {
        if (!open) return;
        const answer = answerOf(result, failed);
        if (answer.kind === "state" && answer.here !== null) {
          if (item === "git-identity") setHere(answer.here);
          if (item === "github-token") setGithubAccount(answer.here.githubAccount);
        }
        setAnswers((now) => ({ ...now, [item]: answer }));
      });
    return () => {
      open = false;
    };
  }, [run, environmentId, name, failed]);

  const name_ = gitName ?? here?.gitName ?? "";
  const email = gitEmail ?? here?.gitEmail ?? "";
  const checkButton = (item: Item) => (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      disabled={busy[item] === true}
      onClick={() => void call(item, "check")}
    >
      <T>Check</T>
    </Button>
  );
  const clearButton = (item: Item) => (
    <Button
      type="button"
      size="xs"
      variant="outline"
      disabled={busy[item] === true}
      onClick={() => void call(item, "clear")}
    >
      <T $context="Button: removes a saved credential from the workspace">Clear</T>
    </Button>
  );

  return (
    <div className="space-y-3 rounded-md border border-border p-3">
      <p className="text-muted-foreground">
        <T>
          These stay inside the workspace through save and wake until you clear them. Nothing is
          shown back once saved.
        </T>
      </p>
      <CredentialRow title={<T>Git identity</T>} answer={answers["git-identity"]}>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void call("git-identity", "set", `${name_.trim()}\n${email.trim()}`);
          }}
        >
          <div className="space-y-1">
            <Label htmlFor={`ws-${name}-git-name`}>
              <T>Name</T>
            </Label>
            <Input
              id={`ws-${name}-git-name`}
              size="sm"
              value={name_}
              onChange={(event) => setGitName(event.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`ws-${name}-git-email`}>
              <T>Email</T>
            </Label>
            <Input
              id={`ws-${name}-git-email`}
              size="sm"
              type="email"
              value={email}
              onChange={(event) => setGitEmail(event.target.value)}
            />
          </div>
          <Button
            type="submit"
            size="xs"
            disabled={busy["git-identity"] === true || name_.trim() === "" || email.trim() === ""}
          >
            <T>Set identity</T>
          </Button>
          {clearButton("git-identity")}
          {checkButton("git-identity")}
        </form>
      </CredentialRow>
      <CredentialRow title={<T>GitHub</T>} answer={answers["github-token"]}>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const value = githubToken.trim();
            setGithubToken("");
            void call("github-token", "set", value);
          }}
        >
          <div className="space-y-1">
            <Label htmlFor={`ws-${name}-github-token`}>
              <T>GitHub token</T>
            </Label>
            <Input
              id={`ws-${name}-github-token`}
              size="sm"
              type="password"
              autoComplete="off"
              value={githubToken}
              onChange={(event) => setGithubToken(event.target.value)}
            />
          </div>
          <Button
            type="submit"
            size="xs"
            disabled={busy["github-token"] === true || githubToken.trim() === ""}
          >
            <T>Set token</T>
          </Button>
          {githubAccount === null ? null : (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy["github-token"] === true}
              onClick={() => void call("github-token", "copy")}
            >
              <T>
                Use this computer’s GitHub sign-in (<Var>{githubAccount}</Var>)
              </T>
            </Button>
          )}
          {clearButton("github-token")}
          {checkButton("github-token")}
        </form>
        {/* Ready needs no sign-in; the token field above still replaces it. */}
        {isReady(answers["github-token"]) ? null : (
          <p className="text-muted-foreground">
            {githubAccount === null ? (
              <T>Paste a GitHub token, or sign in inside: open Terminal and run gh auth login.</T>
            ) : (
              <T>
                Paste a GitHub token, copy the one this computer uses for <Var>{githubAccount}</Var>
                , or sign in inside: open Terminal and run gh auth login.
              </T>
            )}
          </p>
        )}
      </CredentialRow>
      <CredentialRow title={<T>Model</T>} answer={answers["model-key"]}>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const value = modelKey.trim();
            setModelKey("");
            void call("model-key", "set", value);
          }}
        >
          <div className="space-y-1">
            <Label htmlFor={`ws-${name}-model-key`}>
              <T>Model API key</T>
            </Label>
            <Input
              id={`ws-${name}-model-key`}
              size="sm"
              type="password"
              autoComplete="off"
              value={modelKey}
              onChange={(event) => setModelKey(event.target.value)}
            />
          </div>
          <Button
            type="submit"
            size="xs"
            disabled={busy["model-key"] === true || modelKey.trim() === ""}
          >
            <T>Set key</T>
          </Button>
          {clearButton("model-key")}
          {checkButton("model-key")}
        </form>
        <p className="text-muted-foreground">
          <T>
            A LibraOS key or another model API key, for the Claude and Codex workers inside. Or sign
            in to a Claude or ChatGPT subscription inside: open Terminal and run claude, or codex
            login.
          </T>
        </p>
      </CredentialRow>
    </div>
  );
}

function isReady(answer: Answer | undefined): boolean {
  return answer?.kind === "state" && answer.state === "ready";
}

function CredentialRow({
  title,
  answer,
  children,
}: {
  readonly title: ReactNode;
  readonly answer: Answer | undefined;
  readonly children: ReactNode;
}) {
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-2">
        <h4 className="font-medium">{title}</h4>
        {answer?.kind === "state" ? (
          <span className={answer.state === "ready" ? "text-success" : "text-muted-foreground"}>
            <CredentialState state={answer.state} />
          </span>
        ) : answer === undefined ? (
          <span className="text-muted-foreground">
            <T>Checking…</T>
          </span>
        ) : null}
      </div>
      {answer?.kind === "state" && answer.reason !== null ? (
        <p className="text-muted-foreground">{answer.reason}</p>
      ) : null}
      {answer?.kind === "error" ? <WorkspaceError error={answer.error} /> : null}
      {children}
    </section>
  );
}

function CredentialState({
  state,
}: {
  readonly state: Extract<Answer, { kind: "state" }>["state"];
}) {
  switch (state) {
    case "ready":
      return <T>Ready</T>;
    case "not_set":
    case "cleared":
      return <T>Not set</T>;
    case "not_signed_in":
      return <T>Not signed in</T>;
    case "set":
      return <T>Saved</T>;
    case "unknown":
      return <T>Couldn’t tell</T>;
  }
}

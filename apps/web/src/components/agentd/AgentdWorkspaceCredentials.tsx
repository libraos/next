import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type {
  AgentdWorkspaceCredential,
  AgentdWorkspaceCredentialHere,
  AgentdWorkspaceCredentialItem,
} from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, Var } from "gt-react";
import { useEffect, useState, type ReactNode } from "react";

import { agentdEnvironment } from "../../lib/agentdState";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { WorkspaceError } from "./AgentdWorkspaceAccess";
import { onGitHubSignIn, setGitHubSignIn } from "./workspaceGitHub";
import { WorkspaceGitHubSignIn } from "./WorkspaceGitHubSignIn";

type Item = AgentdWorkspaceCredentialItem;
type Answer = AgentdWorkspaceCredential;
const ITEMS = ["git-identity", "github-token", "model-key"] as const satisfies ReadonlyArray<Item>;

function answerOf(result: AtomCommandResult<Answer, unknown>, failed: string): Answer {
  return result._tag === "Success"
    ? result.value
    : { kind: "error", error: { code: "failed", message: failed } };
}

/** What's set inside a running workspace, and setting it: git identity, GitHub, a model key. */
export type CredentialChange = "set" | "clear" | "copy" | "signIn";

export function AgentdWorkspaceCredentials({
  environmentId,
  name,
  onUpdated,
  atGitHub = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  /** Brought here for the GitHub sign-in: it is scrolled to. */
  readonly atGitHub?: boolean;
  /** An item was set, copied or cleared inside, as its check afterwards confirms. */
  readonly onUpdated?: ((item: Item, action: CredentialChange) => void) | undefined;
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
  // A ready item's form stays folded until the person chooses to change it.
  const [changing, setChanging] = useState<Partial<Record<Item, boolean>>>({});

  const failed = gt`LibraOS Engine didn’t finish the command.`;

  async function call(item: Item, action: "check" | "set" | "clear" | "copy", value?: string) {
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
    if (action === "check" || answer.kind !== "state") return;
    // What waits for a sign-in in the workspace goes on with this computer's too.
    if (item === "github-token")
      setGitHubSignIn(
        environmentId,
        name,
        action === "copy" && githubAccount !== null
          ? { kind: "signedIn", login: githubAccount, copied: true }
          : null,
      );
    onUpdated?.(item, action);
  }

  function show(item: Item, answer: Answer) {
    if (answer.kind === "state" && answer.here !== null) {
      if (item === "git-identity") setHere(answer.here);
      if (item === "github-token") setGithubAccount(answer.here.githubAccount);
    }
    setAnswers((now) => ({ ...now, [item]: answer }));
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opening the panel asks the workspace, over SSH, what is set inside it; so does a GitHub sign-in, which can finish from the chat too.
  useEffect(() => {
    let open = true;
    const check = () => {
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
    };
    check();
    // A copied one is checked by its own click.
    const stop = onGitHubSignIn(environmentId, name, (signIn) => {
      if (signIn.copied !== true) check();
    });
    return () => {
      open = false;
      stop();
    };
  }, [run, environmentId, name, failed]);

  const github = answers["github-token"];
  // Access LibraOS gives through the account stays as it is.
  const fromConsole = github?.kind === "state" && github.source === "console";
  const name_ = gitName ?? here?.gitName ?? "";
  const email = gitEmail ?? here?.gitEmail ?? "";
  const folded = (item: Item) => {
    const answer = answers[item];
    return answer?.kind === "state" && answer.state === "ready" && changing[item] !== true;
  };
  const unfold = (item: Item) => setChanging((now) => ({ ...now, [item]: true }));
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
      <T context="Button: removes a saved credential from the workspace">Clear</T>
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
      <CredentialRow
        item="git-identity"
        title={<T>Git identity</T>}
        answer={answers["git-identity"]}
      >
        {folded("git-identity") ? (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => unfold("git-identity")}
            >
              <T context="Button: shows the form to change a saved git identity">Change</T>
            </Button>
            {clearButton("git-identity")}
            {checkButton("git-identity")}
          </div>
        ) : (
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
        )}
      </CredentialRow>
      <CredentialRow
        item="github-token"
        title={<T>GitHub</T>}
        optional
        answer={github}
        shown={atGitHub}
      >
        {fromConsole ? null : (
          <WorkspaceGitHubSignIn
            engine={environmentId}
            name={name}
            another={github?.kind === "state" && github.state === "ready"}
            onSignedIn={() => onUpdated?.("github-token", "signIn")}
          />
        )}
        <div className="flex flex-wrap gap-2">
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
        </div>
        <p className="text-muted-foreground">
          <T>Needed for private repositories, pushes and pull requests.</T>{" "}
          {githubAccount === null ? null : (
            <T>
              Or use this computer’s GitHub sign-in: that copies the GitHub token it uses for{" "}
              <Var>{githubAccount}</Var> into the workspace.
            </T>
          )}
        </p>
      </CredentialRow>
      <CredentialRow item="model-key" title={<T>Model</T>} answer={answers["model-key"]}>
        {folded("model-key") ? (
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="xs" variant="outline" onClick={() => unfold("model-key")}>
              <T>Use my own key</T>
            </Button>
            {checkButton("model-key")}
          </div>
        ) : (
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
        )}
        {folded("model-key") ? null : (
          <p className="text-muted-foreground">
            <T>
              Optional: LibraOS Engine gives the workspace a key of its own from the gateway. Use a
              LibraOS key or another model API key instead, for the Claude and Codex workers inside.
              Or sign in to a Claude or ChatGPT subscription inside: open Terminal and run claude,
              or codex login.
            </T>
          </p>
        )}
      </CredentialRow>
    </div>
  );
}

const scrollTo = (row: HTMLElement | null) => row?.scrollIntoView({ block: "center" });

function CredentialRow({
  item,
  title,
  optional = false,
  shown = false,
  answer,
  children,
}: {
  readonly item: Item;
  readonly title: ReactNode;
  readonly optional?: boolean;
  /** Scrolled to as it opens. */
  readonly shown?: boolean;
  readonly answer: Answer | undefined;
  readonly children: ReactNode;
}) {
  return (
    <section className="space-y-2" ref={shown ? scrollTo : undefined}>
      <div className="flex flex-wrap items-baseline gap-2">
        <h4 className="font-medium">{title}</h4>
        {optional ? (
          <span className="text-muted-foreground">
            <T context="Tag: a workspace credential that isn't needed to run tasks">Optional</T>
          </span>
        ) : null}
        {answer?.kind === "state" ? (
          <span className={answer.state === "ready" ? "text-success" : "text-muted-foreground"}>
            {answer.state === "ready" && answer.source !== undefined ? (
              <CredentialSource item={item} source={answer.source} />
            ) : (
              <CredentialState state={answer.state} />
            )}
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

/** Where a ready item comes from, as Engine's check names it. */
function CredentialSource({
  item,
  source,
}: {
  readonly item: Item;
  readonly source: NonNullable<Extract<Answer, { kind: "state" }>["source"]>;
}) {
  switch (source) {
    case "console":
      return <T>From LibraOS Console</T>;
    case "workspace_key":
      return <T>Through the LibraOS gateway</T>;
    case "sign_in":
      return <T>Signed in inside</T>;
    case "person":
      return item === "model-key" ? <T>Your own key</T> : <T>Set by you</T>;
  }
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

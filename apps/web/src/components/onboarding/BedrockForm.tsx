import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceConfig,
} from "@t3tools/contracts/providerInstance";
import { T, useGT, useMessages } from "gt-react";
import { useId, useState, type FormEvent } from "react";

import { usePersistEnvironmentProviderInstanceMutation } from "../../hooks/useSettings";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

export const BEDROCK_CLAUDE_INSTANCE_ID = ProviderInstanceId.make("bedrockClaude");
const REGION = /^[a-z]{2}(-[a-z]+)+-\d$/;

/** Claude Code through AWS Bedrock, with the AWS credentials it finds unless a key or profile is given. */
function bedrockClaudeInstance(input: {
  readonly region: string;
  readonly key: string;
  readonly profile: string;
}): ProviderInstanceConfig {
  const key = input.key.trim();
  const profile = input.profile.trim();
  return {
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: "Claude Code · Bedrock",
    enabled: true,
    environment: [
      { name: "CLAUDE_CODE_USE_BEDROCK", value: "1", sensitive: false },
      { name: "AWS_REGION", value: input.region.trim(), sensitive: false },
      ...(key === "" ? [] : [{ name: "AWS_BEARER_TOKEN_BEDROCK", value: key, sensitive: true }]),
      ...(profile === "" ? [] : [{ name: "AWS_PROFILE", value: profile, sensitive: false }]),
    ],
  };
}

/** Adds Claude Code on AWS Bedrock as its own provider, beside the Claude Code that uses its sign-in. */
export function BedrockForm({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const persist = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const [region, setRegion] = useState("us-east-1");
  const [key, setKey] = useState("");
  const [profile, setProfile] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const regionValid = REGION.test(region.trim());

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !regionValid) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    const result = await persist({
      operation: "upsert",
      instanceId: BEDROCK_CLAUDE_INSTANCE_ID,
      instance: bedrockClaudeInstance({ region, key, profile }),
    });
    setBusy(false);
    if (result._tag === "Failure") {
      const cause = squashAtomCommandFailure(result);
      setError(thrownErrorMessage(cause, m) || gt`Could not reach this environment.`);
      return;
    }
    setKey("");
    setSaved(true);
  };

  return (
    <form
      onSubmit={submit}
      aria-label={gt`AWS Bedrock`}
      className="space-y-3 rounded-lg border border-border bg-card px-4 py-3 text-sm"
    >
      <div className="space-y-1">
        <label htmlFor={`${id}-region`} className="block font-medium text-foreground">
          <T>AWS region</T>
        </label>
        <Input
          id={`${id}-region`}
          autoComplete="off"
          spellCheck={false}
          value={region}
          disabled={busy}
          aria-invalid={!regionValid || undefined}
          onChange={(event) => setRegion(event.currentTarget.value)}
        />
      </div>
      <div className="space-y-1">
        <label htmlFor={`${id}-key`} className="block font-medium text-foreground">
          <T>Bedrock API key (optional)</T>
        </label>
        <Input
          id={`${id}-key`}
          // A CSS-masked text field still exposes its value to screen readers.
          type="password"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          data-1p-ignore
          data-lpignore="true"
          data-bwignore
          value={key}
          disabled={busy}
          onChange={(event) => setKey(event.currentTarget.value)}
        />
      </div>
      <div className="space-y-1">
        <label htmlFor={`${id}-profile`} className="block font-medium text-foreground">
          <T>AWS profile (optional)</T>
        </label>
        <Input
          id={`${id}-profile`}
          autoComplete="off"
          spellCheck={false}
          placeholder="default"
          value={profile}
          disabled={busy}
          onChange={(event) => setProfile(event.currentTarget.value)}
        />
      </div>
      <p className="text-muted-foreground">
        <T>
          Without a key or profile, Claude Code uses the AWS credentials it finds on this
          environment. The key stays on this environment.
        </T>
      </p>
      {error === null ? null : (
        <p role="alert" className="text-destructive-foreground">
          {error}
        </p>
      )}
      {saved ? (
        <p role="status">
          <T>Claude Code · Bedrock is in the model picker. Change or remove it in Providers.</T>
        </p>
      ) : null}
      <Button type="submit" size="sm" disabled={busy || !regionValid}>
        {busy ? <T>Saving…</T> : <T>Add Claude Code · Bedrock</T>}
      </Button>
    </form>
  );
}

import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  customGatewayAgentsOf,
  defaultGatewayName,
  type CustomGatewayAgent,
  type CustomGatewayFormat,
  type CustomGatewaySaveInput,
  type CustomGatewaySummary,
} from "@t3tools/contracts/customGateway";
import { T, useGT, useMessages, Var } from "gt-react";
import { useId, useState, type FormEvent } from "react";

import { useCustomGatewayCommands, useCustomGateways } from "../../lib/customGatewayState";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";

const agents: ReadonlyArray<{ readonly id: CustomGatewayAgent; readonly label: string }> = [
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "opencode", label: "opencode" },
  { id: "pi", label: "Pi" },
  { id: "antigravity", label: "Antigravity" },
];

/** A provider's own API offered by name: its URL and format are known, so the form only asks for the key. */
export interface EndpointPreset {
  readonly name: string;
  readonly url: string;
  readonly format: CustomGatewayFormat;
  readonly keyRequired: boolean;
  /** Shown so another host can be entered, for a local server such as Ollama. */
  readonly urlEditable: boolean;
}

/** Add a gateway by URL: its agents appear in the model picker under the name it is given. */
export function CustomGatewayForm({
  environmentId,
  preset,
}: {
  readonly environmentId: EnvironmentId;
  readonly preset?: EndpointPreset | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const { canChange, add } = useCustomGatewayCommands(environmentId);
  const [url, setUrl] = useState(preset?.url ?? "");
  const [format, setFormat] = useState<CustomGatewayFormat>(preset?.format ?? "openai");
  const [key, setKey] = useState("");
  const [name, setName] = useState(preset?.name ?? "");
  // Agents the user turned off; the ones the format cannot serve are off whatever is here.
  const [declined, setDeclined] = useState<ReadonlySet<CustomGatewayAgent>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The gateway's model list could not be read: the user may type the ids instead.
  const [modelsProblem, setModelsProblem] = useState<string | null>(null);
  const [models, setModels] = useState("");
  const [confirmation, setConfirmation] = useState<{
    gateway: CustomGatewaySummary;
    previousListUpdatedAt: number;
  } | null>(null);
  const { data: gatewayList, dataUpdatedAt } = useCustomGateways(environmentId);
  const saved =
    confirmation === null
      ? null
      : gatewayList !== null && dataUpdatedAt > confirmation.previousListUpdatedAt
        ? (gatewayList.gateways.find((gateway) => gateway.id === confirmation.gateway.id) ?? null)
        : confirmation.gateway;
  const [extensionKey, setExtensionKey] = useState("");
  const disabled = busy || !canChange;
  const keyRequired = preset ? preset.keyRequired : format !== "openai";
  const availableAgents = customGatewayAgentsOf(format);
  const chosen = availableAgents.filter((agent) => !declined.has(agent));
  const formats = [
    { id: "openai", label: "OpenAI", description: gt`OpenAI supports Codex, opencode, and Pi.` },
    {
      id: "anthropic",
      label: "Anthropic",
      description: gt`Anthropic supports Claude Code and opencode.`,
    },
    {
      id: "both",
      label: gt`Both`,
      description: gt`One key for Claude Code, Codex, opencode, Pi, and Antigravity.`,
    },
  ] as const;

  const otherAgent =
    saved?.format === "openai" ? "Claude Code" : saved?.format === "anthropic" ? "Codex" : null;

  const save = async (input: CustomGatewaySaveInput) => {
    setBusy(true);
    setError(null);
    const result = await add({ environmentId, input });
    setBusy(false);
    if (result._tag === "Failure") {
      const cause = squashAtomCommandFailure(result);
      setError(thrownErrorMessage(cause, m) || gt`Could not reach this environment.`);
      return;
    }
    if (result.value.kind === "modelsProblem") {
      setModelsProblem(result.value.message);
      return;
    }
    setConfirmation({ gateway: result.value.gateway, previousListUpdatedAt: dataUpdatedAt });
    setExtensionKey("");
    if ("extendId" in input) return;
    setUrl(preset?.url ?? "");
    setKey("");
    setName(preset?.name ?? "");
    setModels("");
    setModelsProblem(null);
  };

  const addGateway = (typed: ReadonlyArray<string> | undefined) =>
    save({
      url,
      format,
      agents: chosen,
      ...(key.trim() === "" ? {} : { key }),
      ...(name.trim() === "" ? {} : { name }),
      ...(typed === undefined ? {} : { models: typed }),
    });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (disabled || url.trim() === "" || chosen.length === 0 || (keyRequired && key.trim() === ""))
      return;
    void addGateway(undefined);
  };

  const typedModels = models
    .split(/[\n,]/)
    .map((model) => model.trim())
    .filter((model) => model !== "");

  return (
    <form
      onSubmit={submit}
      aria-label={preset?.name ?? gt`Custom endpoint`}
      className="space-y-3 rounded-lg border border-border bg-card px-4 py-3 text-sm"
    >
      {preset && !preset.urlEditable ? null : (
        <div className="space-y-1">
          <label htmlFor={`${id}-url`} className="block font-medium text-foreground">
            <T>Endpoint URL</T>
          </label>
          <Input
            id={`${id}-url`}
            type="url"
            aria-describedby={`${id}-url-hint`}
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://gateway.example.com/v1"
            value={url}
            disabled={disabled}
            onChange={(event) => {
              setUrl(event.currentTarget.value);
              setModelsProblem(null);
            }}
          />
          <p id={`${id}-url-hint`} className="text-xs text-muted-foreground">
            {gt`A trailing /v1 is optional for every format.`}
          </p>
        </div>
      )}
      {preset ? null : (
        <fieldset className="space-y-1">
          <legend className="font-medium text-foreground">
            <T>Format</T>
          </legend>
          <div className="space-y-1.5">
            {formats.map((entry) => (
              <label
                key={entry.id}
                className="flex cursor-pointer flex-wrap items-center gap-x-2 rounded-md border border-border px-3 py-1.5 has-checked:border-primary/60"
              >
                <input
                  type="radio"
                  name={`${id}-format`}
                  value={entry.id}
                  aria-labelledby={`${id}-${entry.id}-label`}
                  aria-describedby={`${id}-${entry.id}-description`}
                  checked={format === entry.id}
                  disabled={disabled}
                  onChange={() => {
                    setFormat(entry.id);
                    setModelsProblem(null);
                  }}
                  className="accent-primary"
                />
                <span id={`${id}-${entry.id}-label`}>{entry.label}</span>
                <span
                  id={`${id}-${entry.id}-description`}
                  className="text-xs text-muted-foreground"
                >
                  {entry.description}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div className="space-y-1">
        <label htmlFor={`${id}-key`} className="block font-medium text-foreground">
          {keyRequired ? <T>Key</T> : <T>Key (optional)</T>}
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
          required={keyRequired}
          disabled={disabled}
          onChange={(event) => setKey(event.currentTarget.value)}
        />
      </div>
      <div className="space-y-1">
        <label htmlFor={`${id}-name`} className="block font-medium text-foreground">
          <T>Name</T>
        </label>
        <Input
          id={`${id}-name`}
          autoComplete="off"
          placeholder={url.trim() ? defaultGatewayName(url) : gt`Named after its URL's host`}
          value={name}
          disabled={disabled}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      </div>
      <fieldset className="space-y-1">
        <legend className="font-medium text-foreground">
          <T>Which agents should use this gateway?</T>
        </legend>
        <div className="flex flex-wrap gap-2">
          {agents.map((agent) => {
            const speaks = availableAgents.includes(agent.id);
            return (
              <label
                key={agent.id}
                className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-1.5 has-checked:border-primary/60 has-disabled:cursor-not-allowed has-disabled:opacity-60"
              >
                <input
                  type="checkbox"
                  checked={speaks && !declined.has(agent.id)}
                  disabled={disabled || !speaks}
                  onChange={(event) => {
                    const next = new Set(declined);
                    if (event.currentTarget.checked) next.delete(agent.id);
                    else next.add(agent.id);
                    setDeclined(next);
                  }}
                  className="accent-primary"
                />
                {agent.label}
              </label>
            );
          })}
        </div>
      </fieldset>
      <p className="text-muted-foreground">
        <T>
          The key stays on this environment. Its models are read from the endpoint's model list.
        </T>
      </p>
      {saved === null ? null : (
        <div className="space-y-2 rounded-md border border-border p-3">
          <div role="status">
            <p>
              {gt`${{ gateway: saved.name }} is used by ${{
                agents: saved.agents
                  .map((id) => agents.find((agent) => agent.id === id)?.label ?? id)
                  .join(", "),
              }}.`}
            </p>
            {otherAgent === null ? null : (
              <p>{gt`The built-in ${{ agent: otherAgent }} still uses its own sign-in.`}</p>
            )}
          </div>
          {otherAgent === null ? null : (
            <>
              {saved.hasKey ? null : (
                <div className="space-y-1">
                  <label htmlFor={`${id}-extension-key`}>{gt`Gateway key`}</label>
                  <Input
                    id={`${id}-extension-key`}
                    type="password"
                    autoComplete="off"
                    data-1p-ignore
                    data-lpignore="true"
                    data-bwignore
                    value={extensionKey}
                    disabled={disabled}
                    onChange={(event) => setExtensionKey(event.currentTarget.value)}
                  />
                </div>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled || (!saved.hasKey && extensionKey.trim() === "")}
                onClick={() =>
                  void save({
                    extendId: saved.id,
                    ...(saved.hasKey ? {} : { key: extensionKey }),
                  })
                }
              >
                {gt`Also use ${{ gateway: saved.name }} for ${{ agent: otherAgent }}`}
              </Button>
            </>
          )}
        </div>
      )}
      {error === null ? null : (
        <p role="alert" className="text-destructive-foreground">
          {error}
        </p>
      )}
      {modelsProblem === null ? (
        <Button
          type="submit"
          size="sm"
          disabled={
            disabled ||
            url.trim() === "" ||
            chosen.length === 0 ||
            (keyRequired && key.trim() === "")
          }
        >
          {busy ? <T>Checking…</T> : <T>Add gateway</T>}
        </Button>
      ) : (
        <div className="space-y-2">
          <p role="alert" className="text-destructive-foreground">
            <T>
              Could not read the model list: <Var>{modelsProblem}</Var>
            </T>
          </p>
          <label htmlFor={`${id}-models`} className="block font-medium text-foreground">
            <T>Model ids</T>
          </label>
          <Textarea
            id={`${id}-models`}
            spellCheck={false}
            placeholder={gt`One per line, or separated by commas`}
            value={models}
            disabled={disabled}
            onChange={(event) => setModels(event.currentTarget.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              disabled={
                disabled ||
                typedModels.length === 0 ||
                chosen.length === 0 ||
                (keyRequired && key.trim() === "")
              }
              onClick={() => void addGateway(typedModels)}
            >
              <T>Save with these models</T>
            </Button>
            <Button type="submit" variant="outline" size="sm" disabled={disabled}>
              <T>Try again</T>
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}

import { describe, expect, it } from "vite-plus/test";
import { SecretProviderId } from "@t3tools/contracts/secretReference";

import {
<<<<<<< HEAD:apps/web/src/components/settings/ProviderInstanceCard.test.ts
  deriveProviderModelsForDisplay,
=======
  editProviderEnvironmentVariable,
>>>>>>> upstream/main:packages/client-runtime/src/providerEnvironmentVariables.test.ts
  nextProviderEnvironmentWithFieldSecret,
  nextProviderEnvironmentWithFieldValue,
} from "./providerEnvironmentVariables.ts";

describe("deriveProviderModelsForDisplay", () => {
  it("shows exactly the live list for an agent whose models come from the Gateway", () => {
    expect(
      deriveProviderModelsForDisplay({
        liveModels: [
          { slug: "gpt-7-nova", name: "GPT-7 Nova", isCustom: true, capabilities: null },
        ],
        customModels: [{ slug: "old-custom", name: "old-custom", capabilities: null }],
        gatewayListed: true,
      }).map((model) => model.slug),
    ).toEqual(["gpt-7-nova"]);
  });

  it("leaves out a saved model the Gateway sub-provider's key denies in a mixed account", () => {
    expect(
      deriveProviderModelsForDisplay({
        liveModels: [
          { slug: "openai/gpt-5.4", name: "GPT-5.4", isCustom: false, capabilities: null },
          { slug: "libraos/openai/gpt-6-luna", name: "Luna", isCustom: true, capabilities: null },
        ],
        customModels: [
          { slug: "libraos/openai/gpt-6-astra", name: "Astra", capabilities: null },
          { slug: "libraos/openai/gpt-6-luna", name: "Luna", capabilities: null },
          { slug: "uni/x", name: "x", capabilities: null },
        ],
        liveAuth: { status: "authenticated", endpointProviders: ["libraos"] },
      }).map((model) => model.slug),
    ).toEqual(["openai/gpt-5.4", "libraos/openai/gpt-6-luna", "uni/x"]);
  });
});

describe("provider environment helpers", () => {
  const cursorApiKeyField = {
    name: "CURSOR_API_KEY",
    label: "Cursor API key",
    sensitive: true,
  };

  it("writes dedicated provider secrets as sensitive environment variables", () => {
    expect(
      nextProviderEnvironmentWithFieldValue(
        [{ name: "EXTRA_FLAG", value: "1", sensitive: false }],
        cursorApiKeyField,
        "  cursor-key  ",
      ),
    ).toEqual([
      { name: "EXTRA_FLAG", value: "1", sensitive: false },
      { name: "CURSOR_API_KEY", value: "cursor-key", sensitive: true },
    ]);
  });

  it("replaces redacted provider secrets without preserving redaction markers", () => {
    expect(
      nextProviderEnvironmentWithFieldValue(
        [
          {
            name: "CURSOR_API_KEY",
            value: "",
            sensitive: true,
            valueRedacted: true,
          },
        ],
        cursorApiKeyField,
        "new-key",
      ),
    ).toEqual([{ name: "CURSOR_API_KEY", value: "new-key", sensitive: true }]);
  });

  it("points a stored provider secret at a secret provider and drops the stored value", () => {
    const secret = {
      provider: SecretProviderId.make("personal"),
      reference: "op://Private/Cursor/credential",
    };
    const stored = [{ name: "CURSOR_API_KEY", value: "", sensitive: true, valueRedacted: true }];
    const referenced = nextProviderEnvironmentWithFieldSecret(stored, cursorApiKeyField, secret);

    expect(referenced).toEqual([{ name: "CURSOR_API_KEY", value: secret, sensitive: true }]);
    expect(
      nextProviderEnvironmentWithFieldSecret(referenced, cursorApiKeyField, undefined),
    ).toEqual([]);
  });
});

describe("editProviderEnvironmentVariable", () => {
  const stored = { name: "FAKE_API_KEY", value: "", sensitive: true, valueRedacted: true };
  const plain = { name: "BASE_URL", value: "https://example.com", sensitive: false };
  const environment = [stored, plain];
  const reserved = {
    fieldNames: new Set(["KIRO_API_KEY"]),
    managedNames: new Set(["HTTPS_PROXY"]),
  };

  it("keeps a stored secret untouched until its value is replaced", () => {
    const edit = { name: "RENAMED", sensitive: false };
    expect(
      editProviderEnvironmentVariable(environment, stored, { ...edit, value: null }, reserved),
    ).toEqual({
      environment,
    });
    expect(
      editProviderEnvironmentVariable(environment, stored, { ...edit, value: "new" }, reserved),
    ).toEqual({
      environment: [
        { name: "RENAMED", value: "new", sensitive: false, valueRedacted: false },
        plain,
      ],
    });
  });

  it("refuses names that are invalid, taken, or pinned by the policy", () => {
    const issue = (name: string) =>
      editProviderEnvironmentVariable(
        environment,
        null,
        { name, sensitive: true, value: "x" },
        reserved,
      );
    expect(issue("1ST")).toEqual({ issue: "name" });
    expect(issue("BASE_URL")).toEqual({ issue: "duplicate" });
    expect(issue("KIRO_API_KEY")).toEqual({ issue: "field" });
    expect(issue("HTTPS_PROXY")).toEqual({ issue: "managed" });
  });
});

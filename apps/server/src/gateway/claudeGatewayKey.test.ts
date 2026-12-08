import { assert, describe, it } from "@effect/vitest";

import { claudeEndpointKey, withLibraosClaudeKey } from "./claudeGatewayKey.ts";

const GATEWAY = "https://api.libraos.com";
const MODEL_KEY = "lk_model_key_0123456789";
// The Cloud Workers key a device sign-in also makes; the Gateway refuses it on /v1.
const JOB_KEY = "lk_job_api_key_9876543210";

describe("claudeEndpointKey", () => {
  it("sends the connected key to LibraOS Gateway whatever Claude's settings name", () => {
    assert.strictEqual(
      claudeEndpointKey(
        { ANTHROPIC_AUTH_TOKEN: JOB_KEY },
        { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_API_KEY: MODEL_KEY },
        MODEL_KEY,
      ),
      MODEL_KEY,
    );
    assert.strictEqual(
      claudeEndpointKey(
        { ANTHROPIC_BASE_URL: `${GATEWAY}/`, ANTHROPIC_API_KEY: JOB_KEY },
        { ANTHROPIC_AUTH_TOKEN: "sk-relay" },
        MODEL_KEY,
      ),
      MODEL_KEY,
    );
  });

  it("keeps an endpoint's own key elsewhere, or with no key connected", () => {
    // Settings env beats the process env, and Claude's endpoint with it.
    assert.strictEqual(
      claudeEndpointKey(
        { ANTHROPIC_BASE_URL: "https://relay.example", ANTHROPIC_AUTH_TOKEN: "sk-relay" },
        { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_API_KEY: MODEL_KEY },
        MODEL_KEY,
      ),
      "sk-relay",
    );
    assert.strictEqual(
      claudeEndpointKey(
        {},
        { ANTHROPIC_BASE_URL: "https://api.libraos.com.example", ANTHROPIC_API_KEY: "sk-own" },
        MODEL_KEY,
      ),
      "sk-own",
    );
    assert.strictEqual(
      claudeEndpointKey(
        { ANTHROPIC_AUTH_TOKEN: JOB_KEY },
        { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_API_KEY: MODEL_KEY },
        undefined,
      ),
      JOB_KEY,
    );
    // An empty variable is unset for Claude.
    assert.strictEqual(
      claudeEndpointKey(
        { ANTHROPIC_AUTH_TOKEN: "" },
        { ANTHROPIC_BASE_URL: "https://relay.example", ANTHROPIC_API_KEY: "sk-own" },
        "",
      ),
      "sk-own",
    );
  });
});

describe("withLibraosClaudeKey", () => {
  it("gives a Claude process at the Gateway the connected key, without the Bearer token", () => {
    const launch = withLibraosClaudeKey(
      {},
      { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_AUTH_TOKEN: JOB_KEY, PATH: "/usr/bin" },
      MODEL_KEY,
    );
    assert.deepStrictEqual(launch.environment, {
      ANTHROPIC_BASE_URL: GATEWAY,
      ANTHROPIC_API_KEY: MODEL_KEY,
      PATH: "/usr/bin",
    });
    // No settings file names a key, so the key stays off the command line.
    assert.isUndefined(launch.settingsEnv);
  });

  it("overrides a key Claude's settings files name, in flag settings", () => {
    const environment = { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_API_KEY: MODEL_KEY };
    const expected = { ANTHROPIC_AUTH_TOKEN: "", ANTHROPIC_API_KEY: MODEL_KEY };
    assert.deepStrictEqual(
      withLibraosClaudeKey({ ANTHROPIC_AUTH_TOKEN: JOB_KEY }, environment, MODEL_KEY).settingsEnv,
      expected,
    );
    assert.deepStrictEqual(
      withLibraosClaudeKey({ ANTHROPIC_API_KEY: JOB_KEY }, environment, MODEL_KEY).settingsEnv,
      expected,
    );
    // A settings file that sends Claude to the Gateway counts too.
    assert.deepStrictEqual(
      withLibraosClaudeKey(
        { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_AUTH_TOKEN: JOB_KEY },
        {},
        MODEL_KEY,
      ),
      { environment: { ANTHROPIC_API_KEY: MODEL_KEY }, settingsEnv: expected },
    );
    // The connected key itself needs no override.
    assert.isUndefined(
      withLibraosClaudeKey({ ANTHROPIC_API_KEY: MODEL_KEY }, environment, MODEL_KEY).settingsEnv,
    );
  });

  it("leaves another endpoint, or a device with no key connected, as it is", () => {
    const relay = {
      ANTHROPIC_BASE_URL: "https://relay.example",
      ANTHROPIC_AUTH_TOKEN: "sk-relay",
    };
    assert.deepStrictEqual(withLibraosClaudeKey({}, relay, MODEL_KEY), {
      environment: relay,
      settingsEnv: undefined,
    });
    // A settings endpoint elsewhere beats the instance's Gateway endpoint.
    const gateway = { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_API_KEY: MODEL_KEY };
    assert.strictEqual(
      withLibraosClaudeKey({ ANTHROPIC_BASE_URL: "https://relay.example" }, gateway, MODEL_KEY)
        .environment,
      gateway,
    );
    const signedOut = { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_AUTH_TOKEN: JOB_KEY };
    assert.deepStrictEqual(withLibraosClaudeKey({}, signedOut, undefined), {
      environment: signedOut,
      settingsEnv: undefined,
    });
  });
});

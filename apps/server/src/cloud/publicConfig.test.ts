import { assert, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { vi } from "vite-plus/test";

import { makeCloudCliOAuthConfig } from "./publicConfig.ts";

const provideEnv = (env: Readonly<Record<string, string>>) =>
  Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })));

it.effect("derives direct Clerk OAuth endpoints from statically injected public config", () =>
  Effect.gen(function* () {
    const config = yield* makeCloudCliOAuthConfig({
      clerkPublishableKeyFallback: "pk_test_Y2xlcmsuZXhhbXBsZS50ZXN0JA==",
      clerkCliOAuthClientIdFallback: "oauth_client_embedded",
    }).pipe(provideEnv({}));

    assert.deepEqual(config, {
      tokenEndpoint: "https://clerk.example.test/oauth/token",
      deviceAuthorizationEndpoint: "https://clerk.example.test/oauth/device_authorization",
      clientId: "oauth_client_embedded",
      loopbackPort: 34338,
      redirectUri: "http://127.0.0.1:34338/callback",
      scopes: ["openid", "profile", "email", "offline_access"],
    });
  }),
);

// LibraOS Next: the server's host enrollment, link recovery and `connect` CLI all wait on this.
it.effect("has no hosted relay config with this build's defaults, even with every value set", () =>
  Effect.gen(function* () {
    vi.stubEnv("T3CODE_RELAY_URL", "https://relay.example.test");
    vi.stubEnv("T3CODE_CLERK_PUBLISHABLE_KEY", "pk_test_Y2xlcmsuZXhhbXBsZS50ZXN0JA==");
    vi.stubEnv("T3CODE_CLERK_CLI_OAUTH_CLIENT_ID", "oauth_client_env");
    vi.resetModules();
    const [cliConfig, serverConfig] = yield* Effect.promise(() =>
      Promise.all([import("./hasCloudPublicConfig.ts"), import("./publicConfig.ts")]),
    );
    assert.isFalse(cliConfig.hasCloudPublicConfig);
    assert.isFalse(serverConfig.hasCloudPublicConfig);
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        vi.unstubAllEnvs();
        vi.resetModules();
      }),
    ),
  ),
);

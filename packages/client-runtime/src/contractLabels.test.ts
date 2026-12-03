import {
  gitHubCliInstallHint,
  gitLabCliInstallHint,
  jujutsuInstallHint,
} from "@t3tools/source-control-core/shared/installHints";
import { RUN_STOPPED_BY_PROVIDER_REASON, RUN_STOPPED_BY_USER_REASON } from "@t3tools/contracts";
import { mFallback } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";
import { describe, expect, it } from "vite-plus/test";

import { sourceControlInstallHintText, runStopReasonLabel } from "./contractLabels.ts";

describe("runStopReasonLabel", () => {
  const german = ((message, options) => `de: ${mFallback(message, options)}`) as MFunctionType;

  it("translates the reasons the server writes when no one gave one", () => {
    expect(runStopReasonLabel(RUN_STOPPED_BY_USER_REASON, german)).toBe("de: Stopped by user");
    expect(runStopReasonLabel(RUN_STOPPED_BY_PROVIDER_REASON, german)).toBe(
      "de: Stopped by the provider",
    );
  });

  it("shows an agent's own reason as written", () => {
    expect(runStopReasonLabel("Stopped by an agent: tests pass", german)).toBe(
      "Stopped by an agent: tests pass",
    );
  });
});

describe("sourceControlInstallHintText", () => {
  const hints = [jujutsuInstallHint, gitHubCliInstallHint, gitLabCliInstallHint];

  it.each(["darwin", "linux", "win32"])("translates every %s install hint", (platform) => {
    for (const hint of hints.map((forPlatform) => forPlatform(platform))) {
      // Unknown hints come back as is without reaching the translator.
      let translated = 0;
      const resolve: MFunctionType = (encoded, options) => {
        translated += 1;
        return mFallback(encoded, options);
      };
      expect(sourceControlInstallHintText(hint, resolve)).toBe(hint);
      expect(translated, hint).toBe(1);
    }
  });

  it.each(["linux", "win32"])("offers no Homebrew command on %s", (platform) => {
    for (const hint of hints.map((forPlatform) => forPlatform(platform))) {
      expect(hint).not.toContain("brew");
    }
  });
});

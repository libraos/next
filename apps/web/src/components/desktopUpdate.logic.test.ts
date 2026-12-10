import { describe, expect, it } from "vite-plus/test";
import type { DesktopUpdateState } from "@t3tools/contracts";

import {
  getDesktopUpdateActionLabel,
  getDesktopUpdateButtonTooltip,
  getDesktopUpdateOfferDescription,
  getDesktopUpdateReleaseHistoryUrl,
  getDesktopUpdateReleaseUrl,
  getDesktopUpdateActionError,
  installDesktopUpdate,
  resolveDesktopUpdateButtonAction,
} from "./desktopUpdate.logic";

const baseState: DesktopUpdateState = {
  enabled: true,
  status: "idle",
  channel: "latest",
  currentVersion: "1.0.0",
  hostArch: "x64",
  appArch: "x64",
  runningUnderArm64Translation: false,
  availableVersion: null,
  downloadedVersion: null,
  releaseNotes: [],
  omittedReleaseCount: 0,
  downloadPercent: null,
  checkedAt: null,
  message: null,
  errorContext: null,
  canRetry: false,
};

describe("desktop update button state", () => {
  it("names the offered version on the button and in the description", () => {
    const available: DesktopUpdateState = {
      ...baseState,
      status: "available",
      availableVersion: "0.5.2",
    };
    expect(getDesktopUpdateActionLabel(available)).toBe("Download 0.5.2");
    expect(getDesktopUpdateOfferDescription(available)).toBe("Version 0.5.2 is available.");

    const downloaded: DesktopUpdateState = {
      ...available,
      status: "downloaded",
      downloadedVersion: "0.5.2",
      downloadPercent: 100,
    };
    expect(getDesktopUpdateActionLabel(downloaded)).toBe("Install 0.5.2");
    expect(getDesktopUpdateOfferDescription(downloaded)).toBe("Version 0.5.2 is available.");

    // A failed download offers the same release again.
    const failedDownload: DesktopUpdateState = {
      ...baseState,
      status: "error",
      availableVersion: "0.5.2",
      errorContext: "download",
    };
    expect(getDesktopUpdateActionLabel(failedDownload)).toBe("Download 0.5.2");
  });

  it("offers nothing to name while up to date or checking", () => {
    for (const status of ["up-to-date", "checking", "downloading"] as const) {
      const state: DesktopUpdateState = { ...baseState, status, availableVersion: "0.5.2" };
      expect(getDesktopUpdateActionLabel(state)).toBeNull();
      expect(getDesktopUpdateOfferDescription(state)).toBeNull();
    }
  });

  it("keeps retry action available after a download error", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "error",
      availableVersion: "1.1.0",
      message: "network timeout",
      errorContext: "download",
      canRetry: true,
    };
    expect(resolveDesktopUpdateButtonAction(state)).toBe("download");
    expect(getDesktopUpdateButtonTooltip(state)).toContain("Click to retry");
  });

  it("reports an install the desktop refuses after accepting it", async () => {
    const downloaded: DesktopUpdateState = {
      ...baseState,
      status: "downloaded",
      availableVersion: "1.1.0",
      downloadedVersion: "1.1.0",
    };
    const failed: DesktopUpdateState = {
      ...downloaded,
      message: "OSStatus error -60006.",
      errorContext: "install",
      canRetry: true,
    };
    const listeners = new Set<(state: DesktopUpdateState) => void>();
    const emit = (state: DesktopUpdateState) => listeners.forEach((listener) => listener(state));
    const install = installDesktopUpdate({
      onUpdateState: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      installUpdate: async () => {
        // A retry's pre-install check can restore the previous failure before the restart starts.
        emit(failed);
        return { accepted: true, completed: false, state: downloaded };
      },
    });
    let settled = false;
    void install.then(() => {
      settled = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);
    emit(failed);
    const result = await install;
    expect(getDesktopUpdateActionError(result)).toBe("OSStatus error -60006.");
    expect(listeners.size).toBe(0);
  });

  it("prefers a newly available release over a stale downloaded version", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "available",
      availableVersion: "1.2.0",
      downloadedVersion: "1.1.0",
    };
    expect(resolveDesktopUpdateButtonAction(state)).toBe("download");
  });
});

describe("desktop update UI helpers", () => {
  it("links the configured repository's releases", () => {
    expect(getDesktopUpdateReleaseHistoryUrl("libraos/next")).toBe(
      "https://github.com/libraos/next/releases",
    );
    expect(getDesktopUpdateReleaseUrl("1.2.3", "libraos/next")).toBe(
      "https://github.com/libraos/next/releases/tag/v1.2.3",
    );
  });

  it.each(["", "owner/repo/extra", "owner#notes/repo", "owner/repo?tab=notes"])(
    "has no release page without a valid configured repository: %s",
    (repository) => {
      expect(getDesktopUpdateReleaseHistoryUrl(repository)).toBeNull();
      expect(getDesktopUpdateReleaseUrl("1.2.3", repository)).toBeNull();
    },
  );
});

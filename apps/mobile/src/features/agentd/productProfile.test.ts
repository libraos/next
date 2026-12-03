import { describe, expect, it } from "vite-plus/test";

import { rememberedSettingsPage } from "../layout/workspace/workspace-tab-navigation";
import { settingsNavigationState } from "../settings/settings-navigation";
import { mobileProductProfile, scheduledTaskScreenOptions } from "./productProfile";

describe("mobile automation profile", () => {
  it.each(["settings/scheduled-tasks", "settings/scheduled-tasks/new", undefined])(
    "disables schedule screens and omits their inbound path (%s)",
    (path) => {
      const screen = scheduledTaskScreenOptions(path);
      expect(screen.if()).toBe(false);
      expect(screen).not.toHaveProperty("linking");
    },
  );

  it("does not restore a previously open schedules page and still opens Engine", () => {
    const state = { routes: [{ name: "Home" }] };
    expect(rememberedSettingsPage({ settings: "SettingsScheduledTasks" })).toBe(
      "SettingsEnvironments",
    );
    expect(settingsNavigationState(state, "SettingsScheduledTasks").routes.at(-1)?.name).toBe(
      "Settings",
    );
    expect(settingsNavigationState(state, "SettingsEngine").routes.at(-1)?.name).toBe(
      "SettingsEngine",
    );
    expect(mobileProductProfile.workflows).toBe(true);
  });
});

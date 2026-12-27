import { automationProductProfile } from "@t3tools/shared/agentdProductProfile";

/** Upstream features this build leaves out on the phone, as `apps/web/src/productProfile.ts` does on web. */
export const mobileProductProfile = {
  scheduledTasks: automationProductProfile.scheduledTasks,
  workflows: true,
  agentFeedback: true,
  /** Upstream's year in review, which counts and brands its own product. */
  wrapped: false,
};

export function mobileSettingsRouteAvailable(name: string): boolean {
  return mobileProductProfile.scheduledTasks || !name.startsWith("SettingsScheduledTask");
}

const showScheduledTaskScreens = () => mobileProductProfile.scheduledTasks;

export function scheduledTaskScreenOptions(linking?: string) {
  return {
    if: showScheduledTaskScreens,
    ...(mobileProductProfile.scheduledTasks && linking !== undefined ? { linking } : {}),
  };
}

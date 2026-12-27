import { automationProductProfile } from "@t3tools/shared/agentdProductProfile";

export const mobileAppStoreLinksEnabled = false;

export const productProfile = {
  scheduledTasks: automationProductProfile.scheduledTasks,
  triage: true,
  issues: true,
  pullRequests: true,
  sharingAndAccess: true,
  guestLinks: false,
  mobileApp: mobileAppStoreLinksEnabled,
  workflows: true,
  agentFeedback: true,
  browserCookieImport: false,
  wrapped: false,
};

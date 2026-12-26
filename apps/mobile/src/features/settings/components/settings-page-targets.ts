import { mobileSettingsRouteAvailable } from "../../agentd/productProfile";

/** Settings pages a Settings row opens. */
const ALL_SETTINGS_PAGE_TARGETS = [
  "SettingsEnvironments",
  "SettingsAccess",
  "SettingsNotifications",
  "SettingsThreads",
  "SettingsAbout",
  "SettingsArchive",
  "SettingsAppearance",
  "SettingsLanguage",
  "SettingsNavigation",
  "SettingsThreadRows",
  "SettingsOrganization",
  "SettingsProjectOverview",
  "SettingsEnvironmentSourceControl",
  "SettingsWorktrees",
  "SettingsLabs",
  "SettingsEnvironmentMaintenance",
  "SettingsProviderAccounts",
  "SettingsKeyboard",
  "SettingsVoice",
  "SettingsFollowUp",
  "SettingsScheduledTasks",
  "SettingsTools",
  "SettingsProjectGrouping",
  "SettingsClientStorage",
  "SettingsDiagnostics",
  "SettingsOpenSourceLicenses",
  "SettingsUsage",
] as const;

export type SettingsPageTarget = (typeof ALL_SETTINGS_PAGE_TARGETS)[number];

export const SETTINGS_PAGE_TARGETS = ALL_SETTINGS_PAGE_TARGETS.filter(mobileSettingsRouteAvailable);

export type SettingsLegalDocumentTarget = "SettingsLegal";

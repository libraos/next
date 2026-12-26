import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";

/**
 * A computer's project choices on the Welcome page. They are stored until setup finishes, so a
 * visit to Settings or an app restart during setup keeps them.
 */
export const WelcomeImportSelection = Schema.Struct({
  // Projects listed when the selection changed; projects found later get the defaults.
  knownKeys: Schema.Array(Schema.String),
  keys: Schema.Array(Schema.String),
  // Unchecking the main box also leaves out projects found later, until it is checked again.
  optedOut: Schema.Boolean,
});
export type WelcomeImportSelection = typeof WelcomeImportSelection.Type;

export const StoredWelcomeImportSelection = Schema.NullOr(WelcomeImportSelection);

export const WELCOME_ROLES = [
  "legal",
  "finance",
  "sales",
  "operations",
  "engineer",
  "other",
] as const;

/**
 * The person's field, asked first on the Welcome page, or `skipped`. Null until answered. It only
 * picks what setup recommends: `engineer` gets the coding agents and projects setup, every other
 * answer the LibraOS sign-in and connectors, with nothing to install. Kept on this device.
 */
export const WelcomeRole = Schema.NullOr(Schema.Literals([...WELCOME_ROLES, "skipped"]));
export type WelcomeRole = typeof WelcomeRole.Type;

export const WELCOME_ROLE_KEY = "t3code:welcome-role";

/** Whether developer tools are optional extras for this field rather than missing setup. */
export const developerToolsOptional = (role: WelcomeRole) => role !== null && role !== "engineer";

export const welcomeImportSelectionKey = (environmentId: EnvironmentId) =>
  `t3code:welcome-import-selection:${environmentId}`;

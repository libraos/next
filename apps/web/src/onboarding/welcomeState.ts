import type { EnvironmentId } from "@t3tools/contracts";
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

/**
 * The answer to "Do you write code in this app?": `code` keeps the agents and projects setup,
 * `chat` is the short path of a LibraOS sign-in and connectors with nothing to install. Null
 * until answered. Kept on this device, so it outlives the first run and can be changed.
 */
export const WelcomeSetupPath = Schema.NullOr(Schema.Literals(["code", "chat"]));
export type WelcomeSetupPath = typeof WelcomeSetupPath.Type;

export const WELCOME_SETUP_PATH_KEY = "t3code:welcome-setup-path";

export const welcomeImportSelectionKey = (environmentId: EnvironmentId) =>
  `t3code:welcome-import-selection:${environmentId}`;

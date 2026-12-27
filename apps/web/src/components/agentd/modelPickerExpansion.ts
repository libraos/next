import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";

import { readLocalStorageValue, writeLocalStorageValue } from "~/hooks/useLocalStorage";

const STORAGE_KEY = "agentd:model-picker-expanded:v1";
// Environments are kept most recent first and capped so ones that come and go do not grow storage.
const MAX_STORED_ENVIRONMENTS = 20;
const MAX_STORED_SECTIONS = 100;
const StoredExpandedSections = Schema.Array(
  Schema.Struct({ environmentId: Schema.String, sections: Schema.Array(Schema.String) }),
);
type StoredExpandedSections = typeof StoredExpandedSections.Type;

/** The model picker sections (source folds, backends) the user left open in this environment. */
export function readExpandedModelPickerSections(
  environmentId: EnvironmentId | null,
): ReadonlySet<string> {
  if (!environmentId) return new Set();
  const stored = readLocalStorageValue(STORAGE_KEY, [], StoredExpandedSections);
  return new Set(stored.find((entry) => entry.environmentId === environmentId)?.sections);
}

export function writeModelPickerSectionExpanded(
  environmentId: EnvironmentId | null,
  section: string,
  expanded: boolean,
): void {
  if (!environmentId) return;
  writeLocalStorageValue(
    STORAGE_KEY,
    (stored: StoredExpandedSections) => {
      const current = stored.find((entry) => entry.environmentId === environmentId)?.sections;
      const sections = (current ?? []).filter((key) => key !== section);
      if (expanded) sections.unshift(section);
      const others = stored.filter((entry) => entry.environmentId !== environmentId);
      const next =
        sections.length > 0
          ? [{ environmentId, sections: sections.slice(0, MAX_STORED_SECTIONS) }, ...others]
          : others;
      return next.slice(0, MAX_STORED_ENVIRONMENTS);
    },
    [],
    StoredExpandedSections,
  );
}

<<<<<<< HEAD
import type { ProviderDriverKind } from "@t3tools/contracts";
import { readableModelName } from "@t3tools/client-runtime/agentd/model-names";
=======
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
>>>>>>> upstream/main
import { resolveModelShortName } from "@t3tools/client-runtime/provider-clients";

export type ModelEsque = {
  slug: string;
  name: string;
  shortName?: string | undefined;
  subProvider?: string | undefined;
  aliases?: ReadonlyArray<string> | undefined;
  isDefault?: boolean | undefined;
  badge?: "new" | undefined;
  isLegacy?: boolean | undefined;
  notice?: string | undefined;
  isUnavailable?: boolean | undefined;
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripLeadingQualifier(value: string, qualifier: string | null | undefined): string {
  const trimmedQualifier = qualifier?.trim();
  if (!trimmedQualifier) {
    return value;
  }

  const pattern = new RegExp(`^${escapeRegExp(trimmedQualifier)}(?:\\s*[.:/-]\\s*|\\s+)`, "iu");
  return value.replace(pattern, "").trim() || value;
}

export function getDisplayModelName(
  model: ModelEsque,
  options?: { preferShortName?: boolean },
): string {
  if (options?.preferShortName && model.shortName) {
    return stripLeadingQualifier(model.shortName, model.subProvider);
  }
  return readableModelName(stripLeadingQualifier(model.name, model.subProvider));
}

export function getTriggerDisplayModelName(
  model: ModelEsque,
  driverKind: ProviderDriverKind | null | undefined,
): string {
  const shortName = resolveModelShortName(
    { ...model, name: getDisplayModelName(model) },
    driverKind,
  );
  return getDisplayModelName({ ...model, shortName }, { preferShortName: true });
}

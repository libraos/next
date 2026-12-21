// oxlint-disable effecttsgo/node-builtin-import -- A one-shot CI check; synchronous Node APIs keep it small.
// Fails when a GT catalog message names upstream's product (#528). Run by `vp run i18n:check`, so it
// runs in CI's i18n step and in `vp run check:changed`. The allowlist keys are catalog keys: a changed
// English message gets a new key and has to be judged again.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export const CATALOG_APPS = ["apps/web", "apps/mobile", "apps/desktop"] as const;

// "T3" as a word (T3 Code, T3-Code, T3 team, T3 Connect) and lowercase upstream product names.
// The lowercase `t3` command, t3@version and t3.json stay (agentd/patches/24-product-name-in-sentences.md).
const UPSTREAM_NAMES = [/\bT3\b/, /\bt3[\s-]?(?:code|connect|chat)\b/i];
const IDENTIFIER = /\bT3CODE_\w+|`[^`]*`/g;

export const namesUpstream = (message: unknown): boolean => {
  const text = JSON.stringify(message).replace(IDENTIFIER, "");
  return UPSTREAM_NAMES.some((name) => name.test(text));
};

export type Allowlist = Readonly<Record<string, Readonly<Record<string, string>>>>;

export interface Finding {
  readonly app: string;
  readonly locale: string;
  readonly key: string;
  readonly message: string;
}

export const findUpstreamNames = (
  app: string,
  catalogs: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
  allow: Allowlist,
): ReadonlyArray<Finding> =>
  Object.entries(catalogs).flatMap(([locale, catalog]) =>
    Object.entries(catalog)
      .filter(([key, message]) => allow[app]?.[key] === undefined && namesUpstream(message))
      .map(([key, message]) => ({ app, locale, key, message: JSON.stringify(message) })),
  );

const root = NodePath.resolve(import.meta.dirname, "..");
const readJson = (path: string) => JSON.parse(NodeFS.readFileSync(path, "utf8"));

export const readAllowlist = (): Allowlist =>
  readJson(NodePath.join(root, "agentd/upstream-names.allow.json")).keys;

export const readCatalogs = (app: string): Record<string, Record<string, unknown>> => {
  const dir = NodePath.join(root, app, "src/i18n/translations");
  return Object.fromEntries(
    NodeFS.readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => [name.replace(/\.json$/, ""), readJson(NodePath.join(dir, name))]),
  );
};

export const checkUpstreamNames = (): ReadonlyArray<Finding> => {
  const allow = readAllowlist();
  return CATALOG_APPS.flatMap((app) => findUpstreamNames(app, readCatalogs(app), allow));
};

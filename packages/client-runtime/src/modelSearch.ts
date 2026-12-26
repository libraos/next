import { foldSearchText } from "@t3tools/shared/path";
import { scoreQueryMatch, scoreSubsequenceMatch } from "@t3tools/shared/searchRanking";

<<<<<<< HEAD
import { readableModelName } from "./agentd/modelNames.ts";

// Model names and typed queries can mix precomposed and decomposed accents.
const normalizeModelSearchText = (value: string) => normalizeSearchQuery(value).normalize("NFC");
=======
const normalizeModelSearchText = (value: string) => foldSearchText(value.trim());
>>>>>>> upstream/main

export type ModelPickerSearchableModel = {
  driverKind: string;
  providerDisplayName: string;
  name: string;
  slug?: string;
  shortName?: string;
  subProvider?: string;
  isFavorite?: boolean;
};

const MODEL_PICKER_FAVORITE_SCORE_BOOST = 24;
const MODEL_PICKER_EXACT_NAME_SCORE = -1000;
const IGNORE_POSITION = { ignorePosition: true } as const;

const normalizeOptionalField = (value?: string) => (value ? normalizeModelSearchText(value) : "");

<<<<<<< HEAD
/** The name the picker shows for a raw id (`claude-haiku-5-5` is "Claude Haiku 5.5"), if another. */
function readableName(model: ModelPickerSearchableModel): string | undefined {
  const readable = readableModelName(model.name);
  return readable === model.name ? undefined : readable;
}

// Each field keeps its slot's weight even when an earlier optional field is missing. A raw id's
// readable name weighs as the name, so "Haiku 5.5" finds the row the picker shows by that name.
function getModelPickerSearchFields(model: ModelPickerSearchableModel) {
  const readable = readableName(model);
=======
// Each field keeps its slot's weight even when an earlier optional field is missing.
function getModelPickerSearchFields(
  model: ModelPickerSearchableModel,
  name: string,
  shortName: string,
  slug: string,
) {
>>>>>>> upstream/main
  return [
    name,
    shortName,
    normalizeOptionalField(model.subProvider),
    normalizeOptionalField(model.driverKind),
    normalizeOptionalField(model.providerDisplayName),
    buildModelPickerSearchText(model),
<<<<<<< HEAD
    model.slug,
  ].flatMap((value, index) => [
    ...(value ? [[normalizeModelSearchText(value), index * 10] as const] : []),
    ...(index === 0 && readable ? [[normalizeModelSearchText(readable), 0] as const] : []),
  ]);
=======
    slug,
  ];
>>>>>>> upstream/main
}

function scoreNonFuzzyQueryMatch(field: string, token: string, fieldBase: number): number | null {
  return scoreQueryMatch({
    value: field,
    query: token,
    exactBase: fieldBase,
    prefixBase: fieldBase + 2,
    boundaryBase: fieldBase + 4,
    includesBase: fieldBase + 6,
    ignorePosition: true,
  });
}

const collapseSearchWhitespace = (value: string) => value.replace(/\s+/gu, " ");

function buildModelPickerSearchText(model: ModelPickerSearchableModel): string {
  return normalizeModelSearchText(
    [
      model.name,
      readableName(model),
      model.shortName,
      model.subProvider,
      model.driverKind,
      model.providerDisplayName,
    ]
      .filter((value): value is string => typeof value === "string" && value.length > 0)
      .join(" "),
  );
}

/**
 * Agents' names of several words, which a query may type whole: "Claude Code" is then one agent,
 * not "Claude" and a "Code" that matches the start of "codex". A gateway's agent is named
 * "Agent · Gateway", so each part is a name of its own.
 */
export function modelPickerAgentPhrases(providerDisplayNames: Iterable<string>): string[] {
  const phrases = new Set<string>();
  for (const displayName of providerDisplayNames) {
    for (const part of displayName.split("·")) {
      const phrase = normalizeModelName(part);
      if (phrase.includes(" ")) phrases.add(phrase);
    }
  }
  // Of two names starting at the same word, the longer is the one typed.
  return [...phrases].sort((a, b) => b.length - a.length);
}

function modelPickerQueryTokens(query: string, agentPhrases: ReadonlyArray<string>): string[] {
  const words = normalizeModelSearchText(query)
    .split(/\s+/u)
    .filter((word) => word.length > 0);
  if (agentPhrases.length === 0) return words;
  const phrases = agentPhrases.map((phrase) => phrase.split(" "));
  const tokens: string[] = [];
  for (let index = 0; index < words.length;) {
    const phrase = phrases.find((parts) =>
      parts.every((part, offset) => words[index + offset] === part),
    );
    tokens.push(phrase ? phrase.join(" ") : words[index]!);
    index += phrase?.length ?? 1;
  }
  return tokens;
}

export function scoreModelPickerSearch(
  model: ModelPickerSearchableModel,
  query: string,
  agentPhrases: ReadonlyArray<string> = [],
): number | null {
<<<<<<< HEAD
  return scoreModelPickerTokens(model, modelPickerQueryTokens(query, agentPhrases));
}

function scoreModelPickerTokens(
  model: ModelPickerSearchableModel,
  tokens: ReadonlyArray<string>,
): number | null {
  if (tokens.length === 0) {
    return 0;
  }

  const normalizedQuery = tokens.join(" ");
  if (
    normalizedQuery === normalizeModelName(model.name) ||
    normalizedQuery === normalizeModelName(readableName(model) ?? "") ||
    normalizedQuery === normalizeModelName(model.shortName ?? "")
=======
  const parsed = parseModelPickerQuery(query);
  return parsed === null ? 0 : scoreParsedModelPickerSearch(model, parsed);
}

function parseModelPickerQuery(query: string) {
  const tokens = normalizeModelSearchText(query)
    .split(/\s+/u)
    .filter((token) => token.length > 0);
  return tokens.length === 0 ? null : { tokens, normalizedQuery: tokens.join(" ") };
}

function scoreParsedModelPickerSearch(
  model: ModelPickerSearchableModel,
  parsed: { tokens: string[]; normalizedQuery: string },
): number | null {
  const name = normalizeOptionalField(model.name);
  const shortName = normalizeOptionalField(model.shortName);
  const slug = normalizeOptionalField(model.slug);
  if (
    parsed.normalizedQuery === collapseSearchWhitespace(name) ||
    parsed.normalizedQuery === collapseSearchWhitespace(shortName) ||
    parsed.normalizedQuery === collapseSearchWhitespace(slug)
>>>>>>> upstream/main
  ) {
    return MODEL_PICKER_EXACT_NAME_SCORE;
  }

  const fields = getModelPickerSearchFields(model, name, shortName, slug);
  let score = 0;

  for (const token of parsed.tokens) {
    let best = Number.POSITIVE_INFINITY;
    // Direct hits score at most slot * 10 + 6 and fuzzy hits at least 100, so the first direct hit wins.
    for (let slot = 0; slot < fields.length; slot += 1) {
      const field = fields[slot];
      if (!field) continue;
      const hit = scoreNonFuzzyQueryMatch(field, token, slot * 10);
      if (hit !== null) {
        best = hit;
        break;
      }
    }
    if (best === Number.POSITIVE_INFINITY && token.length >= 3) {
      for (let slot = 0; slot < fields.length && slot * 10 + 100 < best; slot += 1) {
        const field = fields[slot];
        if (!field) continue;
        const fuzzy = scoreSubsequenceMatch(field, token, IGNORE_POSITION);
        if (fuzzy !== null) best = Math.min(best, slot * 10 + 100 + fuzzy);
      }
    }
    if (best === Number.POSITIVE_INFINITY) return null;
    score += best;
  }

  return model.isFavorite ? score - MODEL_PICKER_FAVORITE_SCORE_BOOST : score;
}

/** `agentPhrases`: the items' own agents' names unless given. */
export function rankModelPickerSearch<T>(
  items: ReadonlyArray<T>,
  query: string,
  toSearchable: (item: T) => ModelPickerSearchableModel,
  agentPhrases?: ReadonlyArray<string>,
): T[] {
  const parsed = parseModelPickerQuery(query);
  const ranked: Array<{
    item: T;
    score: number;
    isFavorite: boolean;
    order: number;
  }> = [];
  const searchables = items.map(toSearchable);
  const tokens = modelPickerQueryTokens(
    query,
    agentPhrases ??
      modelPickerAgentPhrases(new Set(searchables.map((model) => model.providerDisplayName))),
  );
  items.forEach((item, order) => {
<<<<<<< HEAD
    const searchable = searchables[order]!;
    const score = scoreModelPickerTokens(searchable, tokens);
=======
    const searchable = toSearchable(item);
    const score = parsed === null ? 0 : scoreParsedModelPickerSearch(searchable, parsed);
>>>>>>> upstream/main
    if (score !== null) {
      ranked.push({
        item,
        score,
        isFavorite: searchable.isFavorite === true,
        order,
      });
    }
  });
  return ranked
    .sort(
      (a, b) =>
        a.score - b.score || Number(b.isFavorite) - Number(a.isFavorite) || a.order - b.order,
    )
    .map((entry) => entry.item);
}

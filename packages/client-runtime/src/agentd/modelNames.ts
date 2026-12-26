// Families whose raw ids read as a known name once spelled out; any other id is shown as it came.
const FAMILIES = new Map([
  ["claude", "Claude"],
  ["gemini", "Gemini"],
  ["gpt", "GPT"],
  ["grok", "Grok"],
]);

const WORD_CASE = new Map([
  ["oss", "OSS"],
  ["tts", "TTS"],
]);

/**
 * The name to show for a model a gateway or agent lists by its raw id only, such as
 * `anthropic/claude-opus-4-8-fast` → "Claude Opus 4.8 Fast", so its variant reads at a glance.
 * A name that already reads as one (it has a space) is returned as it is.
 */
export function readableModelName(name: string): string {
  if (/\s/.test(name)) return name;
  const id = name.slice(name.lastIndexOf("/") + 1);
  const [family = "", ...rest] = id.split("-");
  const familyName = FAMILIES.get(family.toLowerCase());
  // A model id carries a version; without one the id may name something else, such as a test row.
  if (familyName === undefined || !rest.some((part) => /^\d/.test(part))) return name;
  const words: Array<string> = [];
  for (const part of rest) {
    if (part === "") return name;
    const previous = words.at(-1);
    // Claude ids spell a version with dashes (`opus-4-8`); a date suffix stays a word of its own.
    if (/^\d{1,2}$/.test(part) && previous !== undefined && /^\d+(?:\.\d+)*$/.test(previous)) {
      words[words.length - 1] = `${previous}.${part}`;
      continue;
    }
    words.push(WORD_CASE.get(part.toLowerCase()) ?? part.charAt(0).toUpperCase() + part.slice(1));
  }
  // OpenAI writes its version on the family: "GPT-5.5 Mini".
  if (familyName === "GPT" && /^\d/.test(words[0] ?? "")) {
    return [`GPT-${words[0]}`, ...words.slice(1)].join(" ");
  }
  return [familyName, ...words].join(" ");
}

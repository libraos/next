import { expect, it } from "vite-plus/test";

import { readableModelName } from "./modelNames.ts";

it.each([
  ["anthropic/claude-opus-4.8-fast", "Claude Opus 4.8 Fast"],
  ["anthropic/claude-opus-4.8", "Claude Opus 4.8"],
  ["claude-opus-4-8", "Claude Opus 4.8"],
  ["claude-sonnet-4-5-20250929", "Claude Sonnet 4.5 20250929"],
  ["anthropic/claude-3-haiku", "Claude 3 Haiku"],
  ["gemini/gemini-2.5-pro", "Gemini 2.5 Pro"],
  ["openai/gpt-5.5-mini", "GPT-5.5 Mini"],
  ["gpt-oss-120b", "GPT OSS 120b"],
  ["x-ai/grok-4", "Grok 4"],
])("spells out the raw id %s as %s", (id, name) => {
  expect(readableModelName(id)).toBe(name);
});

it.each([
  "Claude Opus 5.5",
  "Qwen/Qwen4-35B-A3B",
  "claude",
  "claude-relay",
  "claude--4",
  "chat-small",
  "fast",
])("leaves %s as it is", (name) => {
  expect(readableModelName(name)).toBe(name);
});

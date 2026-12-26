import { describe, expect, it } from "vite-plus/test";

import { rankModelPickerSearch, scoreModelPickerSearch } from "./modelSearch.ts";

describe("scoreModelPickerSearch", () => {
  it("ranks exact token matches ahead of fuzzier matches", () => {
    const exactScore = scoreModelPickerSearch(
      {
        driverKind: "opencode",
        providerDisplayName: "opencode",
        name: "Claude Opus 4.7",
        subProvider: "GitHub Copilot",
      },
      "copilot opus",
    );
    const fuzzyScore = scoreModelPickerSearch(
      {
        driverKind: "opencode",
        providerDisplayName: "opencode",
        name: "Claude Opus 4.7",
        subProvider: "GitHub Copilot",
      },
      "coplt op",
    );

    expect(exactScore).not.toBeNull();
    expect(fuzzyScore).not.toBeNull();
    expect(exactScore!).toBeLessThan(fuzzyScore!);
  });

  it("matches accents whether they are precomposed, decomposed or left out", () => {
    const model = { driverKind: "pi", providerDisplayName: "Pi", name: "Caf\u00e9 Pro" };
    expect(scoreModelPickerSearch(model, "Cafe\u0301 Pro")).not.toBeNull();
    expect(scoreModelPickerSearch(model, "cafe")).not.toBeNull();
    expect(
      scoreModelPickerSearch({ ...model, name: "Cafe\u0301 Pro" }, "Caf\u00e9 Pro"),
    ).not.toBeNull();
  });
});

type CatalogModel = {
  driverKind: string;
  providerDisplayName: string;
  name: string;
  slug?: string;
  subProvider?: string;
  isFavorite?: boolean;
};

function instanceModels(
  driverKind: string,
  providerDisplayName: string,
  names: ReadonlyArray<string>,
): CatalogModel[] {
  return names.map((name) => ({ driverKind, providerDisplayName, name }));
}

const catalog: CatalogModel[] = [
  ...instanceModels("claudeAgent", "Claude", [
    "Claude Opus 5.5",
    "Claude Sonnet 5.5",
    "Claude Fable 5.1",
    "Claude Fable 5",
    "Claude Opus 5",
    "Claude Opus 4.8",
    "Claude Opus 4.7",
    "Claude Opus 4.6",
    "Claude Opus 4.5",
    "Claude Sonnet 5",
    "Claude Sonnet 4.6",
    "Claude Haiku 5.5",
    "Claude Haiku 4.5",
  ]),
  ...instanceModels("codex", "Codex", [
    "GPT-6.1 Sol",
    "GPT-6 Astra",
    "GPT-6 Luna",
    "GPT-6 Sol",
    "GPT-5.6 Sol",
    "GPT-5.6 Terra",
    "GPT-5.6 Luna",
    "GPT-5.5",
  ]),
  ...instanceModels("grok", "Grok", ["Grok 4.7", "Grok 4.6", "Grok 4.5"]),
  ...instanceModels("antigravity", "Antigravity", [
    "Gemini 3.8 Flash (High)",
    "Gemini 3.8 Flash (Medium)",
    "Gemini 3.8 Flash (Low)",
    "Gemini 3.7 Flash (High)",
    "Gemini 3.7 Flash (Medium)",
    "Gemini 3.7 Flash (Low)",
    "Gemini 3.6 Flash (High)",
    "Gemini 3.6 Flash (Medium)",
    "Gemini 3.6 Flash (Low)",
    "Gemini 3.1 Pro (High)",
    "Gemini 3.1 Pro (Low)",
  ]),
  {
    driverKind: "opencode",
    providerDisplayName: "OpenCode",
    name: "Kimi K3",
    subProvider: "Moonshot",
  },
  {
    driverKind: "opencode",
    providerDisplayName: "OpenCode",
    name: "Kimi K2.5",
    subProvider: "Moonshot",
  },
  {
    driverKind: "opencode",
    providerDisplayName: "OpenCode",
    name: "Kimi K2",
    subProvider: "Moonshot",
  },
  {
    driverKind: "opencode",
    providerDisplayName: "OpenCode",
    name: "DeepSeek V4.1 Flash 1017",
    slug: "opencode-go/deepseek-v4.1-flash",
    subProvider: "OpenCode Go",
  },
];

function search(query: string, models: ReadonlyArray<CatalogModel> = catalog): string[] {
  return rankModelPickerSearch(models, query, (model) => model).map((model) => model.name);
}

describe("rankModelPickerSearch", () => {
  it("keeps newest first when a version token narrows the family", () => {
    expect(search("opus 4")).toEqual([
      "Claude Opus 4.8",
      "Claude Opus 4.7",
      "Claude Opus 4.6",
      "Claude Opus 4.5",
    ]);
    expect(search("opus 5")).toEqual(["Claude Opus 5.5", "Claude Opus 5", "Claude Opus 4.5"]);
    expect(search("opus 5.")).toEqual(["Claude Opus 5.5"]);
  });

  it("still ranks an exact name above newer models that extend it", () => {
    expect(search("gpt-6 sol").slice(0, 2)).toEqual(["GPT-6 Sol", "GPT-6.1 Sol"]);
    expect(search("claude opus 5").slice(0, 2)).toEqual(["Claude Opus 5", "Claude Opus 5.5"]);
    expect(search("Grok 4.6")[0]).toBe("Grok 4.6");
  });

  it("weighs provider matches the same whether or not a model has a sub-provider", () => {
    const openCode = { driverKind: "opencode", providerDisplayName: "OpenCode" };
    expect(
      search("opencode", [
        { ...openCode, name: "Kimi K3", subProvider: "Moonshot" },
        { ...openCode, name: "Big Pickle" },
      ]),
    ).toEqual(["Kimi K3", "Big Pickle"]);
    expect(
      search("work", [
        { driverKind: "acp", providerDisplayName: "Network", name: "Beta" },
        { driverKind: "acp", providerDisplayName: "Work", name: "Alpha", subProvider: "Acme" },
      ]),
    ).toEqual(["Alpha", "Beta"]);
  });

<<<<<<< HEAD
  it("takes an agent's name of several words whole, so Claude Code does not read as Codex", () => {
    const opus = { name: "Claude Opus 5.5", subProvider: "anthropic" };
    const agents = [
      { ...opus, driverKind: "codex", providerDisplayName: "Codex · LibraOS" },
      { ...opus, driverKind: "claudeAgent", providerDisplayName: "Claude Code · LibraOS" },
    ];
    const agentsFor = (query: string) =>
      rankModelPickerSearch(agents, query, (model) => model).map(
        (model) => model.providerDisplayName,
      );
    expect(agentsFor("Claude Code Opus")[0]).toBe("Claude Code · LibraOS");
    expect(agentsFor("claude code")[0]).toBe("Claude Code · LibraOS");
    // Short of the whole name, "code" still starts "codex".
    expect(agentsFor("Claude Cod Opus")[0]).toBe("Codex · LibraOS");
    expect(agentsFor("code opus")[0]).toBe("Codex · LibraOS");
  });

  it("finds a gateway's raw id by the name the picker shows, its words in any order", () => {
    const models = [
      {
        driverKind: "claudeAgent",
        providerDisplayName: "Claude Code · LibraOS",
        name: "Claude Haiku 5.5",
        slug: "claude-haiku-5-5",
      },
      {
        driverKind: "claudeAgent",
        providerDisplayName: "Claude Code · LibraOS",
        name: "Claude Sonnet 5.5",
        slug: "claude-sonnet-5-5",
      },
      ...["claude-haiku-5-5", "claude-sonnet-5-5", "acme/coder-35b"].map((name) => ({
        driverKind: "claudeAgent",
        providerDisplayName: "Claude Code · Company gateway",
        name,
        slug: name,
      })),
    ];
    const found = (query: string) =>
      rankModelPickerSearch(models, query, (model) => model)
        .map((model) => `${model.name} @ ${model.providerDisplayName}`)
        .toSorted();
    for (const query of ["Haiku 5.5", "Claude Haiku", "5.5 haiku", "claude-haiku-5-5"]) {
      expect(found(query)).toEqual([
        "Claude Haiku 5.5 @ Claude Code · LibraOS",
        "claude-haiku-5-5 @ Claude Code · Company gateway",
      ]);
    }
    expect(found("Sonnet 5.5")).toEqual([
      "Claude Sonnet 5.5 @ Claude Code · LibraOS",
      "claude-sonnet-5-5 @ Claude Code · Company gateway",
    ]);
    expect(found("35b")).toEqual(["acme/coder-35b @ Claude Code · Company gateway"]);
=======
  it("ranks a direct match in a later field above a fuzzy match in the name", () => {
    expect(
      search("gpt", [
        { driverKind: "acp", providerDisplayName: "Acme", name: "Great Purple Toad" },
        { driverKind: "acp", providerDisplayName: "Acme", name: "Alpha", slug: "gpt-alpha" },
      ]),
    ).toEqual(["Alpha", "Great Purple Toad"]);
  });

  it("ranks an exact model slug ahead of a favorite partial match", () => {
    expect(
      search("gpt-5.6-sol", [
        {
          driverKind: "codex",
          providerDisplayName: "Codex",
          name: "GPT-5.6 Sol Fast",
          slug: "gpt-5.6-sol-fast",
          isFavorite: true,
        },
        {
          driverKind: "codex",
          providerDisplayName: "Codex",
          name: "GPT-5.6 Sol",
          slug: "gpt-5.6-sol",
        },
      ]),
    ).toEqual(["GPT-5.6 Sol", "GPT-5.6 Sol Fast"]);
>>>>>>> upstream/main
  });
});

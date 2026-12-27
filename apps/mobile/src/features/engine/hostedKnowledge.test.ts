import { AgentdHostedKnowledgeStatus } from "@t3tools/contracts/agentdHostedKnowledge";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { deriveHostedKnowledge } from "./hostedKnowledge";

const decode = Schema.decodeUnknownSync(AgentdHostedKnowledgeStatus);

describe("deriveHostedKnowledge", () => {
  it("waits for LibraOS Engine's answer", () => {
    expect(deriveHostedKnowledge("loading")).toEqual({ kind: "loading" });
  });

  it("says when the state cannot be read, as a warning", () => {
    expect(deriveHostedKnowledge("error")).toEqual({
      kind: "line",
      warn: true,
      text: "Couldn't read the hosted knowledge base from LibraOS Engine.",
    });
  });

  it("shows off and on with documents, size and the workspace address", () => {
    expect(deriveHostedKnowledge(decode({ state: "off", connected: false }))).toEqual({
      kind: "line",
      warn: false,
      text: "Off. Search and ask use only your computer's ledger.",
    });
    expect(
      deriveHostedKnowledge(
        decode({
          state: "on",
          connected: true,
          url: "https://acme.libraos.ai",
          documents: 1,
          size: "1.2 MB",
        }),
      ),
    ).toEqual({
      kind: "line",
      warn: false,
      text: "On: 1 document, 1.2 MB",
      url: "https://acme.libraos.ai",
    });
    expect(
      deriveHostedKnowledge(decode({ state: "on", connected: true, documents: 42, size: "3 MB" })),
    ).toEqual({ kind: "line", warn: false, text: "On: 42 documents, 3 MB" });
  });

  it("explains each reason it is unavailable", () => {
    const why = (fields: Record<string, unknown>) => {
      const view = deriveHostedKnowledge(
        decode({ state: "unavailable", connected: false, ...fields }),
      );
      if (view.kind !== "line") throw new Error("expected a line");
      return view.text;
    };
    expect(why({ reason: "notSetUp" })).toBe("Set up LibraOS Engine on your computer");
    expect(why({ reason: "eulaNotAccepted" })).toContain("libraos-engine init");
    expect(why({ reason: "engineTooOld" })).toContain("libraos-engine upgrade");
    expect(why({ reason: "runtimeConfigured" })).toContain("A local Runtime is configured");
    expect(why({ reason: "missingScope", scope: "kb:write" })).toBe(
      "Your LibraOS key does not have the kb:write scope. Add it on Console's API keys page.",
    );
    expect(why({ reason: "notUsable", message: "workspace answered 503" })).toBe(
      "workspace answered 503",
    );
    expect(why({ reason: "notUsable" })).toBe(
      "LibraOS Engine could not read the hosted knowledge base.",
    );
  });

  it("warns only when it is turned on but not working", () => {
    const view = deriveHostedKnowledge(
      decode({ state: "unavailable", connected: true, reason: "notUsable", message: "refused" }),
    );
    expect(view).toEqual({ kind: "line", warn: true, text: "refused" });
    expect(
      deriveHostedKnowledge(decode({ state: "unavailable", connected: false, reason: "notSetUp" })),
    ).toMatchObject({ warn: false });
  });
});

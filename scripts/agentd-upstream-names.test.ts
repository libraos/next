import { assert, describe, it } from "@effect/vitest";

import { checkUpstreamNames, findUpstreamNames, namesUpstream } from "./agentd-upstream-names.ts";

describe("upstream product names in catalogs (#528)", () => {
  it("flags upstream's names and leaves identifiers alone", () => {
    assert.isTrue(namesUpstream("T3 Code already has a server with this name."));
    assert.isTrue(namesUpstream([["server"], " needs a sign-in in T3 Code"]));
    assert.isTrue(namesUpstream("Aktualisiere den T3-Code-Server."));
    assert.isTrue(namesUpstream("Send this report to the T3 team?"));
    assert.isTrue(namesUpstream("t3 connect devices approve"));
    assert.isTrue(namesUpstream("Run hermes mcp login t3code."));
    assert.isFalse(namesUpstream("LibraOS Next already has a server with this name."));
    assert.isFalse(namesUpstream(["The t3@", ["version"], " update failed."]));
    assert.isFalse(namesUpstream("Use the repository's t3.json, or the current checkout."));
    assert.isFalse(namesUpstream("You can also set a separate T3CODE_HOME."));
    assert.isFalse(namesUpstream("Use `npx t3@latest` if `t3` is missing."));
  });

  it("skips allowlisted keys in every locale", () => {
    const catalogs = {
      en: { a: "Link T3 Chat", b: "Every agent gets it from T3 Code." },
      de: { a: "T3 Chat verknüpfen", b: "Jeder Agent bekommt ihn von T3 Code." },
    };
    const findings = findUpstreamNames("apps/web", catalogs, { "apps/web": { a: "hidden" } });
    assert.deepStrictEqual(
      findings.map((finding) => `${finding.locale}:${finding.key}`),
      ["en:b", "de:b"],
    );
  });

  it("the committed catalogs name upstream only where the allowlist says why", () => {
    assert.deepStrictEqual(checkUpstreamNames(), []);
  });
});

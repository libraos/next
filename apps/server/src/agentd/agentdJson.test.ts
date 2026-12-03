import { describe, expect, it } from "@effect/vitest";

import { agentdTaskRow, routeFields } from "./agentdJson.ts";

describe("Engine routing on task rows", () => {
  it("carries placement, route_reason and route_where from handoff list", () => {
    expect(
      agentdTaskRow({
        id: "hof-abc123",
        title: "Fix export",
        state: "offered",
        placement: "local",
        route_reason: "allowance_exhausted",
        route_where: "auto",
      }),
    ).toMatchObject({
      runsOn: "local",
      placement: "local",
      routeReason: "allowance_exhausted",
      routeWhere: "auto",
    });
  });

  it("leaves them out for an older Engine or a task nothing routed", () => {
    expect(routeFields({})).toEqual({});
    expect(routeFields({ placement: "moon", route_reason: "", route_where: null })).toEqual({});
  });
});

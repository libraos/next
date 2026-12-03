import { describe, expect, it } from "@effect/vitest";

import { createAppStateWakeups, mobileApplicationActiveWakeup } from "./app-state-wakeups";

describe("mobileApplicationActiveWakeup", () => {
  it.each([
    ["inactive without background", null, 5_000, null],
    ["background just under 10 s", 0, 9_999, "application-active-probe"],
    ["background of 10 s or more", 0, 10_000, "application-active-long"],
  ] as const)("%s", (_case, backgroundedAtMs, activeAtMs, expected) => {
    expect(mobileApplicationActiveWakeup(backgroundedAtMs, activeAtMs)).toBe(expected);
  });
});

describe("createAppStateWakeups", () => {
  it("probes the connection on a quick return from the background", () => {
    const wakeupFor = createAppStateWakeups("active", 0);
    expect(wakeupFor("inactive", 100)).toBeNull();
    expect(wakeupFor("background", 200)).toBeNull();
    expect(wakeupFor("active", 3_000)).toBe("application-active-probe");
  });

  it("treats a return after a long background as a long resume", () => {
    const wakeupFor = createAppStateWakeups("active", 0);
    wakeupFor("background", 1_000);
    expect(wakeupFor("active", 11_000)).toBe("application-active-long");
  });

  it("does not probe when the app was only inactive", () => {
    const wakeupFor = createAppStateWakeups("active", 0);
    expect(wakeupFor("inactive", 100)).toBeNull();
    expect(wakeupFor("active", 2_000)).toBeNull();
  });

  it("probes once per return from the background", () => {
    const wakeupFor = createAppStateWakeups("active", 0);
    wakeupFor("background", 100);
    expect(wakeupFor("active", 200)).toBe("application-active-probe");
    expect(wakeupFor("inactive", 300)).toBeNull();
    expect(wakeupFor("active", 400)).toBeNull();
  });

  it("counts the background from launch when the app starts there", () => {
    const wakeupFor = createAppStateWakeups("background", 0);
    expect(wakeupFor("active", 12_000)).toBe("application-active-long");
  });
});

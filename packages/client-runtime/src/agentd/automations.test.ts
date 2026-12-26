import * as DateTime from "effect/DateTime";
import { initializeGT, m, setLocale } from "gt-i18n";
import { afterEach, describe, expect, it } from "vite-plus/test";

import mobileDe from "../../../../apps/mobile/src/i18n/translations/de.json" with { type: "json" };
import mobileRu from "../../../../apps/mobile/src/i18n/translations/ru.json" with { type: "json" };
import webDe from "../../../../apps/web/src/i18n/translations/de.json" with { type: "json" };
import webRu from "../../../../apps/web/src/i18n/translations/ru.json" with { type: "json" };
import webSv from "../../../../apps/web/src/i18n/translations/sv.json" with { type: "json" };
import webZh from "../../../../apps/web/src/i18n/translations/zh.json" with { type: "json" };
import {
  automationEnableCommand,
  automationPlace,
  automationPlaceInWords,
  automationStateInWords,
  cronInWords,
  cronShape,
  cronSkippedMonthsNote,
  dueTimeInWords,
  intervalMessage,
  scheduleActionInput,
} from "./automations.ts";

// A failed assertion must not leave later tests in another language.
const backToEnglish = () => afterEach(async () => void (await setLocale("en")));

describe("cronShape", () => {
  it("reads the shapes a person asks for most", () => {
    expect(cronShape("0 9 * * 1-5")).toEqual({ kind: "weekdays", hour: 9, minute: 0 });
    expect(cronShape("30 7 * * *")).toEqual({ kind: "daily", hour: 7, minute: 30 });
    expect(cronShape("0 9 * * mon,fri")).toEqual({
      kind: "weekly",
      days: [1, 5],
      hour: 9,
      minute: 0,
    });
    expect(cronShape("0 18 * * 0")).toEqual({ kind: "weekly", days: [0], hour: 18, minute: 0 });
    expect(cronShape("0 2 1 * *")).toEqual({ kind: "monthly", day: 1, hour: 2, minute: 0 });
    expect(cronShape("*/15 * * * *")).toEqual({ kind: "every-minutes", every: 15 });
    expect(cronShape("5 */2 * * *")).toEqual({ kind: "every-hours", every: 2, minute: 5 });
    expect(cronShape("0 9 * * 1-7")).toEqual({ kind: "daily", hour: 9, minute: 0 });
    expect(cronShape("0 9 * * 0-7")).toEqual({ kind: "daily", hour: 9, minute: 0 });
    expect(cronShape("0 9 * * 5-7")).toEqual({
      kind: "weekly",
      days: [5, 6, 0],
      hour: 9,
      minute: 0,
    });
  });

  it("calls a step an interval only when it divides its cycle evenly", () => {
    expect(cronShape("*/20 * * * *")).toEqual({ kind: "every-minutes", every: 20 });
    expect(cronShape("*/17 * * * *")).toBeNull();
    expect(cronShape("0 */6 * * *")).toEqual({ kind: "every-hours", every: 6, minute: 0 });
    expect(cronShape("0 */5 * * *")).toBeNull();
    expect(cronInWords("*/17 * * * *")).toBe("On the schedule */17 * * * *");
  });

  it("leaves anything else to be shown as written", () => {
    expect(cronShape("0 25 * * *")).toBeNull();
    expect(cronShape("@daily")).toBeNull();
    expect(cronShape("0 9 1 * 1")).toBeNull();
    expect(cronShape("0 9 * * 1-5-7")).toBeNull();
    expect(cronShape("0 9 * * mon-fri-sun")).toBeNull();
    expect(cronInWords("0 9 * * 1-5-7")).toBe("On the schedule 0 9 * * 1-5-7");
  });
});

describe("cronInWords", () => {
  it("says the schedule in English by default", () => {
    expect(cronInWords("0 9 * * 1-5", undefined, "en-US")).toBe("Every weekday at 9:00 AM");
    expect(cronInWords("0 9 * * mon,fri", undefined, "en-US")).toBe(
      "Every Monday and Friday at 9:00 AM",
    );
    expect(cronInWords("*/1 * * * *", undefined, "en-US")).toBe("Every minute");
    expect(cronInWords("*/10 * * * *", undefined, "en-US")).toBe("Every 10 minutes");
  });

  it("says a plain month restriction in words, and shows the rest as written", () => {
    expect(cronInWords("0 9 * 1 *", undefined, "en-US")).toBe("Every day in January at 9:00 AM");
    expect(cronInWords("0 9 * jan,jul *", undefined, "en-US")).toBe(
      "Every day in January and July at 9:00 AM",
    );
    expect(cronInWords("0 9 * 6-8 1-5", undefined, "en-US")).toBe(
      "Every weekday in June, July, and August at 9:00 AM",
    );
    expect(cronInWords("30 8 * 12 mon", undefined, "en-US")).toBe(
      "Every Monday in December at 8:30 AM",
    );
    expect(cronInWords("0 2 1 3,6,9,12 *", undefined, "en-US")).toBe(
      "On day 1 of March, June, September, and December at 2:00 AM",
    );
    expect(cronInWords("0 9 * 1-12 *", undefined, "en-US")).toBe("Every day at 9:00 AM");
    expect(cronInWords("0 9 * */3 *", undefined, "en-US")).toBe("On the schedule 0 9 * */3 *");
    expect(cronInWords("0 9 * 11-2 *", undefined, "en-US")).toBe("On the schedule 0 9 * 11-2 *");
    expect(cronInWords("0 9 * 13 *", undefined, "en-US")).toBe("On the schedule 0 9 * 13 *");
    expect(cronInWords("0 * * 1 *", undefined, "en-US")).toBe("Every hour at minute 0 in January");
    expect(cronInWords("*/10 * * 6-8 *", undefined, "en-US")).toBe(
      "Every 10 minutes in June, July, and August",
    );
    expect(cronInWords("15 */2 * 12 *", undefined, "en-US")).toBe(
      "Every 2 hours at minute 15 in December",
    );
    expect(cronInWords("*/7 * * 1 *", undefined, "en-US")).toBe("On the schedule */7 * * 1 *");
  });

  it("names cron's Gregorian month in a locale with another calendar", () => {
    expect(cronInWords("0 9 * 1 *", undefined, "en-US-u-ca-hebrew")).toBe(
      "Every day in January at 9:00 AM",
    );
  });
});

describe("Russian interval words", () => {
  backToEnglish();
  it.each([
    ["web", webRu],
    ["mobile", mobileRu],
  ])("keep the singular wording for 1 only (%s)", async (_app, catalog) => {
    await initializeGT({
      defaultLocale: "en",
      locales: ["en", "ru"],
      loadTranslations: async () => catalog,
    });
    await setLocale("ru");
    expect(cronInWords("*/1 * * * *", m, "ru")).toBe("Каждую минуту");
    expect(cronInWords("*/20 * * * *", m, "ru")).toBe("Каждые 20 минут");
    expect(cronInWords("0 * * * *", m, "ru")).toBe("Каждый час, в 0 мин.");
    expect(cronInWords("0 */1 * * *", m, "ru")).toBe("Каждый час, в 0 мин.");
    // 21 is Russian's `one` too, so it needs its count.
    expect(m(intervalMessage({ kind: "every-minutes", every: 21 }))).toBe("Каждую 21 минуту");
    expect(m(intervalMessage({ kind: "every-hours", every: 21, minute: 0 }))).toBe(
      "Каждый 21 час, в 0 мин.",
    );
    // "Runs even when it is off", not "runs while it is off".
    expect(automationPlaceInWords("cloud-runs-off", m).detail).toBe(
      "Работает, даже когда этот компьютер выключен",
    );
  });
});

describe("interval words in other locales", () => {
  backToEnglish();
  it("say every minute and hour in Chinese, whose plurals have no one", async () => {
    await initializeGT({
      defaultLocale: "en",
      locales: ["en", "zh"],
      loadTranslations: async () => webZh,
    });
    await setLocale("zh");
    expect(cronInWords("* * * * *", m, "zh")).toBe("每分钟");
    expect(cronInWords("5 * * * *", m, "zh")).toBe("每小时整点过 5 分钟");
    expect(cronInWords("*/10 * * * *", m, "zh")).toBe("每 10 分钟");
  });

  it("use no Swedish ordinal suffix for an interval", async () => {
    await initializeGT({
      defaultLocale: "en",
      locales: ["en", "sv"],
      loadTranslations: async () => webSv,
    });
    await setLocale("sv");
    expect(cronInWords("*/2 * * * *", m, "sv")).toBe("Med 2 minuters mellanrum");
    expect(cronInWords("0 */2 * * *", m, "sv")).toBe("Med 2 timmars mellanrum vid minut 0");
  });
});

describe("dueTimeInWords", () => {
  it("says a time it cannot read is unknown instead of throwing", () => {
    expect(dueTimeInWords("not a time", "en-US")).toBe("Unknown");
    // Local noon is 15 December in every time zone the test host can be in. The input names its
    // zone, so only adjustForTimeZone moves it onto this host's clock, never the host's parser too.
    const localNoon = DateTime.makeZonedUnsafe("2026-12-15T12:00:00Z", {
      timeZone: DateTime.zoneMakeLocal(),
      adjustForTimeZone: true,
    });
    expect(dueTimeInWords(DateTime.formatIso(localNoon), "en-US")).toMatch(/Dec 15/);
  });
});

describe("automationEnableCommand", () => {
  it("names a file schedule's checkout, quoted when it needs it", () => {
    expect(automationEnableCommand({ name: "deps", source: "engine", repo: null })).toBe(
      "libraos-engine schedule enable deps --source engine",
    );
    expect(
      automationEnableCommand({
        name: "deps",
        source: "engine",
        repo: null,
        digest: "3298b4d4aa70",
      }),
    ).toBe("libraos-engine schedule enable deps --source engine --digest 3298b4d4aa70");
    expect(automationEnableCommand({ name: "deps", source: "file", repo: "/work/app" })).toBe(
      "libraos-engine schedule enable deps --repo /work/app",
    );
    expect(automationEnableCommand({ name: "deps", source: "file", repo: "/work/ana's app" })).toBe(
      "libraos-engine schedule enable deps --repo '/work/ana'\\''s app'",
    );
    // Engine's names can't hold these, but a pasted command must stay one literal argument anyway.
    expect(automationEnableCommand({ name: "a b;rm x", source: "engine", repo: null })).toBe(
      "libraos-engine schedule enable 'a b;rm x' --source engine",
    );
  });
});

describe("automationPlace", () => {
  it("follows Engine's clock for a cloud automation", () => {
    expect(automationPlace("local", "cloud")).toBe("local");
    expect(automationPlace("cloud", "local")).toBe("cloud-starts-here");
    expect(automationPlace("cloud", undefined)).toBe("cloud-starts-here");
    expect(automationPlace("cloud", "cloud")).toBe("cloud-runs-off");
    expect(automationPlaceInWords("cloud-starts-here").detail).toBe(
      "Starts when this computer is on",
    );
    expect(automationPlaceInWords("cloud-runs-off").detail).toBe("Runs while this computer is off");
  });

  it("words Engine's known states and passes on the rest", () => {
    expect(automationStateInWords("enabled")).toBe("On");
    expect(automationStateInWords("paused_by_budget")).toBe("Paused: its spending cap is reached");
    expect(automationStateInWords("paused_by_policy")).toBe("Paused: it needs enabling again");
    expect(automationStateInWords("skipped_policy")).toBe("skipped policy");
  });
});

describe("German schedule words", () => {
  backToEnglish();
  it.each([
    ["web", webDe],
    ["mobile", mobileDe],
  ])("name Monday to Friday, which Werktag would not (%s)", async (_app, catalog) => {
    await initializeGT({
      defaultLocale: "en",
      locales: ["en", "de"],
      loadTranslations: async () => catalog,
    });
    await setLocale("de");
    expect(cronInWords("0 9 * * 1-5", m, "de")).toBe("Montags bis freitags um 9:00");
    expect(cronInWords("0 9 * 1 *", m, "de")).toBe("Jeden Tag im Januar um 9:00");
  });
});

describe("scheduleActionInput", () => {
  const engine = {
    name: "weekday-deps",
    source: "engine",
    repo: null,
    digest: "3298b4d4aa70",
    definition: [{ key: "budget", value: "30m" }],
  } as const;

  it("sends the digest shown with Enable and Delete, and none with Disable or Run now", () => {
    for (const action of ["enable", "remove"] as const)
      expect(scheduleActionInput(action, engine)).toEqual({
        name: "weekday-deps",
        action,
        source: "engine",
        digest: "3298b4d4aa70",
      });
    for (const action of ["disable", "run"] as const)
      expect(scheduleActionInput(action, engine)).toEqual({
        name: "weekday-deps",
        action,
        source: "engine",
      });
  });

  it("sends no Enable or Delete for an Engine schedule listed without a digest", () => {
    const unpinned = { ...engine, digest: null };
    expect(scheduleActionInput("enable", unpinned)).toBeNull();
    expect(scheduleActionInput("remove", unpinned)).toBeNull();
    expect(scheduleActionInput("disable", unpinned)).not.toBeNull();
  });

  it("sends no Enable for a schedule whose definition wasn't read whole", () => {
    const unread = { ...engine, definition: null };
    expect(scheduleActionInput("enable", unread)).toBeNull();
    expect(scheduleActionInput("remove", unread)).not.toBeNull();
  });

  it("names a file schedule's checkout", () => {
    expect(
      scheduleActionInput("enable", {
        name: "nightly",
        source: "file",
        repo: "/srv/app",
        digest: null,
        definition: [],
      }),
    ).toEqual({ name: "nightly", action: "enable", source: "file", repo: "/srv/app" });
  });
});

describe("cronSkippedMonthsNote", () => {
  it("says months without the day are skipped, and only when one is", () => {
    expect(cronSkippedMonthsNote("0 8 31 * *")).toBe("Months without day 31 are skipped.");
    expect(cronSkippedMonthsNote("0 8 30 * *")).toBe("Months without day 30 are skipped.");
    expect(cronSkippedMonthsNote("0 8 29 * *")).toBe("Months without day 29 are skipped.");
    expect(cronSkippedMonthsNote("0 8 31 1,3,5 *")).toBeNull();
    expect(cronSkippedMonthsNote("0 8 31 4 *")).toBe("Months without day 31 are skipped.");
    expect(cronSkippedMonthsNote("0 8 28 * *")).toBeNull();
    expect(cronSkippedMonthsNote("0 9 * * 1-5")).toBeNull();
  });
});

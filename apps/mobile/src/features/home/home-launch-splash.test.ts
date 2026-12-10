import { expect, it } from "vite-plus/test";

import { splashCanHide } from "./home-launch-splash";

const launched = {
  preferencesReady: true,
  preferencesWaitEnded: false,
  shellCachesRead: true,
  homeRowsPending: false,
  waitEnded: false,
};

it.each([
  {
    name: "hides when the cached shells are read and no rows wait for layout",
    input: launched,
    hides: true,
  },
  {
    name: "stops waiting for rows at the limit",
    input: { ...launched, homeRowsPending: true, waitEnded: true },
    hides: true,
  },
  {
    // An iOS keychain read that never answers left a cold launch on the splash.
    name: "stops waiting for preferences that never load at their own limit",
    input: { ...launched, preferencesReady: false, waitEnded: true, preferencesWaitEnded: true },
    hides: true,
  },
])("the launch splash $name", ({ input, hides }) => {
  expect(splashCanHide(input)).toBe(hides);
});

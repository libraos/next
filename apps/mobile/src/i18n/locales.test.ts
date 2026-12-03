import { resolveLocaleSelection } from "@t3tools/client-runtime/locales";
import { expect, it } from "vite-plus/test";

import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "./locales";

it("does not offer Polish or select its retained catalog from the system language", () => {
  expect(SUPPORTED_LOCALES).not.toContain("pl");
  expect(resolveLocaleSelection("pl", ["pl-PL"], SUPPORTED_LOCALES, DEFAULT_LOCALE)).toEqual({
    catalogLocale: "en",
    formattingLocale: "en",
  });
});

import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { WELCOME_ROLE_KEY } from "../../onboarding/welcomeState";
import { WelcomeRoleSettingsRow } from "./WelcomeRoleSettingsRow";

function storedRole(role?: string) {
  if (role === undefined) localStorage.removeItem(WELCOME_ROLE_KEY);
  else localStorage.setItem(WELCOME_ROLE_KEY, JSON.stringify(role));
  return { [Symbol.dispose]: () => localStorage.removeItem(WELCOME_ROLE_KEY) };
}

it("changes the Welcome page's field from Settings and can clear it", async () => {
  using _stored = storedRole("engineer");
  await using _screen = await render(<WelcomeRoleSettingsRow />);
  const field = page.getByRole("combobox", { name: "Your field" });
  await expect.element(field).toHaveTextContent("Engineer or developer");

  await field.click();
  await page.getByRole("option", { name: "Legal" }).click();
  await expect.element(field).toHaveTextContent("Legal");
  expect(JSON.parse(localStorage.getItem(WELCOME_ROLE_KEY)!)).toBe("legal");

  await field.click();
  await page.getByRole("option", { name: "Not set" }).click();
  await expect.element(field).toHaveTextContent("Not set");
  expect(JSON.parse(localStorage.getItem(WELCOME_ROLE_KEY)!)).toBe("skipped");
});

it("shows Not set before the Welcome page has asked", async () => {
  using _stored = storedRole();
  await using _screen = await render(<WelcomeRoleSettingsRow />);
  await expect
    .element(page.getByRole("combobox", { name: "Your field" }))
    .toHaveTextContent("Not set");
});

// oxlint-disable-next-line effecttsgo/node-builtin-import -- a fake OAuth service for the browser and server
import * as NodeHttp from "node:http";
import { expect } from "e2e";

import { startSecondServer } from "./second-server.ts";
import { environmentId, runPromise, test, WEB } from "./t3.ts";

test(
  "finishes local MCP sign-in in the browser and explains the paste fallback",
  WEB,
  async ({ t3, app, browser, screen }) => {
    let origin = "";
    let authorizationUrl: string | undefined;
    let grantRequests = 0;
    const service = NodeHttp.createServer((request, response) => {
      const url = new URL(request.url ?? "/", origin);
      const json = (status: number, value: unknown) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(value));
      };
      switch (url.pathname) {
        case "/mcp":
          if (request.headers.authorization === "Bearer fixture-access-token") return json(200, {});
          response.writeHead(401, {
            "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
          });
          return response.end();
        case "/.well-known/oauth-protected-resource/mcp":
          return json(200, { resource: `${origin}/mcp`, authorization_servers: [origin] });
        case "/.well-known/oauth-authorization-server":
          return json(200, {
            issuer: origin,
            authorization_endpoint: `${origin}/authorize`,
            token_endpoint: `${origin}/token`,
            registration_endpoint: `${origin}/register`,
          });
        case "/register":
          return json(201, { client_id: "fixture-client" });
        case "/authorize": {
          authorizationUrl = url.toString();
          const query = new URLSearchParams({
            redirect_uri: url.searchParams.get("redirect_uri")!,
            state: url.searchParams.get("state")!,
          });
          response.writeHead(200, { "content-type": "text/html" });
          return response.end(
            `<h1>Casebook sign-in</h1><a href="/decision?${query}&amp;choice=approve">Approve access</a>
          <a href="/decision?${query}&amp;choice=decline">Decline access</a>
          <a href="/decision?${query}&amp;choice=fail">Approve with a refused grant</a>`,
          );
        }
        case "/decision": {
          const redirect = new URL(url.searchParams.get("redirect_uri")!);
          const choice = url.searchParams.get("choice");
          if (choice === "decline") redirect.searchParams.set("error", "access_denied");
          else
            redirect.searchParams.set("code", choice === "fail" ? "refused-code" : "fixture-code");
          redirect.searchParams.set("state", url.searchParams.get("state")!);
          response.writeHead(302, { location: redirect.toString() });
          return response.end();
        }
        case "/token": {
          let body = "";
          request.on("data", (chunk) => (body += chunk));
          request.on("end", () => {
            grantRequests += 1;
            if (new URLSearchParams(body).get("code") === "refused-code") {
              json(400, { error: "invalid_grant" });
            } else {
              json(200, { access_token: "fixture-access-token", token_type: "Bearer" });
            }
          });
          return;
        }
        default:
          return json(404, {});
      }
    });
    await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
    const address = service.address();
    if (address === null || typeof address === "string") throw new Error("OAuth port unavailable");
    origin = `http://127.0.0.1:${address.port}`;

    const consent = async (choice: string) => {
      await expect.poll(() => authorizationUrl !== undefined).toBe(true);
      // e2e's Browser fixture stays on the app's tab. Drive the same fixture consent page in a frame.
      await browser.evaluate((url) => {
        document.querySelector("[data-test-oauth-consent]")?.remove();
        const frame = document.createElement("iframe");
        frame.setAttribute("data-test-oauth-consent", "");
        frame.src = url;
        frame.style.width = "100%";
        const dialogs = [...document.querySelectorAll("[data-slot=dialog-popup][data-open]")];
        dialogs.at(-1)?.querySelector("[data-slot=dialog-panel]")?.append(frame);
        return null;
      }, authorizationUrl!);
      const consentPage = browser.frameLocator("[data-test-oauth-consent]");
      await consentPage.getByRole("link", choice, { exact: true }).tap();
      authorizationUrl = undefined;
    };

    const capture = async (name: string) => {
      await browser.evaluate(async () => {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        const surfaces = document.querySelectorAll(
          "[data-slot=dialog-popup], [data-slot=dialog-backdrop], [data-slot=toast]",
        );
        await Promise.allSettled(
          [...surfaces]
            .flatMap((surface) => surface.getAnimations())
            .map(({ finished }) => finished),
        );
        return null;
      });
      await app.screenshot(name);
    };

    try {
      await browser.emulateMedia({ colorScheme: "light" });
      await t3.project("Connector demo");
      await t3.open("/settings/labs");
      await expect(screen.getByRole("switch", "MCP gateway")).toHaveAttribute(
        "aria-checked",
        "false",
      );

      await t3.open("/plugins?pane=connectors");
      await screen.getByRole("button", "Add connector").tap();
      await screen.getByRole("textbox", "URL").fill(`${origin}/mcp`);
      await screen.getByRole("textbox", "Name").fill("casebook");
      await expect(
        screen.getByText("After you add it, use Connect to sign in.", { exact: false }),
      ).toBeVisible();
      await screen.getByRole("button", "Add", { exact: true }).tap();

      await t3.open("/settings/tools");
      const settingsSignIn = screen.getByRole("button", "Sign in to casebook");
      await expect(settingsSignIn).toBeEnabled();
      await settingsSignIn.tap();
      const settingsDialog = screen.getByRole("dialog", "Sign in to casebook");
      await expect(settingsDialog.getByRole("status")).toHaveText(
        "Waiting for approval in your browser…",
      );
      await expect(settingsDialog.getByRole("textbox", "Address after approval")).toBeHidden();
      await browser.evaluate(() => {
        const triggers = document.querySelectorAll<HTMLElement>("[data-slot=collapsible-trigger]");
        [...triggers]
          .find((trigger) => trigger.textContent?.includes("Page didn’t open after approval?"))
          ?.focus();
        return null;
      });
      await browser.keyboard.press("Enter");
      await expect(
        settingsDialog.getByRole("button", "Page didn’t open after approval?"),
      ).toHaveAttribute("aria-expanded", "true");
      await expect(settingsDialog.getByRole("textbox", "Address after approval")).toBeVisible();
      await settingsDialog.getByRole("button", "Open sign-in page").tap();
      await consent("Approve access");
      await expect(settingsDialog).toBeHidden();
      await expect(screen.getByRole("button", "Sign out of casebook")).toBeVisible();
      expect(grantRequests).toBe(1);
      await screen.getByRole("button", "Sign out of casebook").tap();
      await expect(settingsSignIn).toBeEnabled();

      await t3.open("/plugins?pane=connectors");
      const connect = screen.getByRole("button", "Connect", { exact: true });
      await expect(connect).toBeVisible();
      await connect.tap();
      const dialog = screen.getByRole("dialog", "Sign in to casebook");
      await expect(dialog.getByRole("status")).toHaveText("Waiting for approval in your browser…");
      await expect(
        dialog.getByText("This window closes when sign-in finishes.", { exact: false }),
      ).toBeVisible();
      await expect(dialog.getByRole("textbox")).toBeHidden();
      expect(await dialog.textContent()).not.toMatch(/\blabs\b|\bgateway\b/i);
      await capture("desktop-light-waiting");
      await browser.emulateMedia({ colorScheme: "dark" });
      await expect(browser.locator("html.dark")).toHaveAttribute("class", /dark/);
      await capture("desktop-dark-waiting");
      await consent("Decline access");
      await expect(dialog.getByRole("alert")).toHaveText("Sign-in was declined.");
      expect(grantRequests).toBe(1);
      await dialog.getByRole("button", "Try again").tap();
      await consent("Approve with a refused grant");
      await expect(dialog.getByRole("alert")).toHaveText(/Sign-in failed/);
      await dialog.getByRole("button", "Try again").tap();
      await consent("Approve access");
      await expect(dialog).toBeHidden();
      await expect(screen.getByRole("button", "Sign out", { exact: true })).toBeVisible();
      await expect(screen.getByText(/Muse Code and Pi/)).toBeVisible();
      expect(grantRequests).toBe(3);
      await capture("desktop-signed-in");
      await screen.getByRole("button", "Sign out", { exact: true }).tap();
      await expect(connect).toBeVisible();

      const second = startSecondServer(app.baseUrl);
      try {
        const { host, token } = await second.ready;
        await t3.open("/settings/connections");
        await screen.getByRole("button", "Add environment").tap();
        const pair = screen.getByRole("dialog");
        await pair.getByPlaceholder("backend.example.com").fill(host);
        await pair.getByPlaceholder("PAIRCODE").fill(token);
        await pair.getByRole("button", "Add environment").tap();
        await screen.getByRole("dialog", "Backend added").waitFor();

        const machine = await runPromise(environmentId(host));
        await t3.open(`/settings/tools?machine=${encodeURIComponent(machine)}`);
        await screen.getByRole("button", "Add server", { exact: true }).tap();
        const addServer = screen.getByRole("dialog", "Add an MCP server");
        await addServer.getByRole("textbox", "Name").fill("remote-casebook");
        await addServer.getByRole("button", "URL", { exact: true }).tap();
        await addServer.getByRole("textbox", "URL").fill(`${origin}/mcp`);
        await addServer.getByRole("button", "Add server", { exact: true }).tap();
        const remote = screen.getByRole("dialog", "Sign in to remote-casebook");
        await expect(remote.getByRole("textbox", "Address after approval")).toBeVisible();
        await expect(remote.getByText("This window closes", { exact: false })).toBeHidden();
        await remote.getByRole("button", "Open sign-in page").tap();
        await expect.poll(() => authorizationUrl !== undefined).toBe(true);
        await remote.getByRole("textbox", "Address after approval").fill(authorizationUrl!);
        await remote.getByRole("button", "Finish sign-in").tap();
        await expect(remote.getByRole("alert")).toHaveText(/starting with http:\/\/127\.0\.0\.1/);
        expect(grantRequests).toBe(3);
        const request = new URL(authorizationUrl!);
        const callback = new URL(request.searchParams.get("redirect_uri")!);
        callback.searchParams.set("code", "fixture-code");
        callback.searchParams.set("state", request.searchParams.get("state")!);
        await remote.getByRole("textbox", "Address after approval").fill(callback.toString());
        await remote.getByRole("button", "Finish sign-in").tap();
        await expect(remote).toBeHidden();
        await expect(screen.getByRole("button", "Sign out of remote-casebook")).toBeVisible();
        expect(grantRequests).toBe(4);
      } finally {
        await second.stop();
      }

      await browser.setViewport({ width: 390, height: 844 });
      await browser.addInitScript(() => {
        Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (iPhone)" });
      });
      await t3.open("/plugins?pane=connectors");
      await connect.tap();
      await expect(dialog.getByRole("textbox", "Address after approval")).toBeVisible();
      await expect(dialog.getByText("This window closes", { exact: false })).toBeHidden();
      await capture("phone-dark-paste");
      await browser.emulateMedia({ colorScheme: "light" });
      await expect(browser.locator("html.dark")).toHaveCount(0);
      await capture("phone-light-paste");
    } finally {
      await new Promise<void>((resolve) => service.close(() => resolve()));
    }
  },
);

import type { ConsoleAccountState } from "@t3tools/client-runtime/account";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../../index.css";
import { render } from "../../../../test/render";
import type { AccountComputer } from "./consoleAccountCommands";

const state = vi.hoisted(() => ({
  account: { _tag: "SignedOut" } as ConsoleAccountState,
  computers: [] as ReadonlyArray<AccountComputer>,
  saved: [] as ReadonlyArray<string>,
  run: vi.fn(),
  opened: vi.fn(),
}));

// The connection platform reads the session too; here it never signs in.
vi.mock("./consoleAccount", () => ({
  consoleAccountStateAtom: "account",
  consoleAccount: new Promise(() => {}),
  consoleAccountChanges: Stream.never,
}));
vi.mock("./consoleAccountCommands", () => ({
  accountComputersAtom: "computers",
  startConsoleSignIn: "sign-in",
  cancelConsoleSignIn: "cancel",
  signOutOfConsole: "sign-out",
  refreshAccountComputers: "refresh",
}));
vi.mock("@effect/atom-react", async (importOriginal) => {
  const original = await importOriginal<typeof import("@effect/atom-react")>();
  return {
    ...original,
    useAtomValue: (atom: unknown) =>
      atom === "account"
        ? state.account
        : atom === "computers"
          ? AsyncResult.success(state.computers)
          : original.useAtomValue(atom as never),
  };
});
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: (command: string) => () => state.run(command),
}));
vi.mock("~/state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/state/environments")>()),
  useEnvironments: () => ({
    environments: state.saved.map((environmentId) => ({ environmentId })),
  }),
}));
vi.mock("~/lib/libraosGatewayState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/lib/libraosGatewayState")>()),
  openLibraosSignInPage: state.opened,
}));

import { AccountComputers } from "./AccountComputers";

it("offers the sign-in, then shows the code to check and a way back to the page", async () => {
  state.account = { _tag: "SignedOut", ended: "expired" };
  state.run.mockResolvedValue({ _tag: "Success", value: { verificationUriComplete: "x" } });
  {
    await using _ = await render(<AccountComputers />);
    await expect.element(page.getByText("The sign-in code ran out. Start again.")).toBeVisible();
    await page.getByRole("button", { name: "Sign in to LibraOS" }).click();
    expect(state.run).toHaveBeenCalledWith("sign-in");
  }

  state.account = {
    _tag: "SigningIn",
    code: {
      userCode: "ABCD-EFGH",
      verificationUri: "https://console.example.com/device",
      verificationUriComplete: "https://console.example.com/device?user_code=ABCD-EFGH",
      expiresAtMillis: 0,
    },
  };
  await using _ = await render(<AccountComputers />);
  await expect.element(page.getByText("ABCD-EFGH")).toBeVisible();
  await page.getByRole("button", { name: "Continue in browser" }).click();
  expect(state.opened).toHaveBeenCalledWith(
    "https://console.example.com/device?user_code=ABCD-EFGH",
  );
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(state.run).toHaveBeenCalledWith("cancel");
});

it("lists the account's computers that are not open here yet, with what to do", async () => {
  state.account = {
    _tag: "SignedIn",
    accountId: "t1:jo",
    email: "jo@example.com",
    workspace: "jo",
  };
  state.saved = ["env-here"];
  state.computers = [
    { environmentId: "env-here", name: "Already here", online: true },
    { environmentId: "env-asleep", name: "Studio", online: false, unavailableReason: "offline" },
    {
      environmentId: "env-waiting",
      name: "Office",
      online: false,
      unavailableReason: "pending-approval",
    },
  ];
  state.run.mockResolvedValue({ _tag: "Success", value: undefined });
  await using _ = await render(<AccountComputers />);

  await expect.element(page.getByText("jo@example.com")).toBeVisible();
  // One saved on this device is in the environments list, not repeated here.
  await expect.element(page.getByText("Already here")).not.toBeInTheDocument();
  await expect
    .element(page.getByText("Offline. Open LibraOS Next on that computer."))
    .toBeVisible();
  await expect
    .element(
      page.getByText(
        "Waiting for approval. On that computer, open Settings, then Phone, and approve this device.",
      ),
    )
    .toBeVisible();
  await page.getByRole("button", { name: "Check again" }).first().click();
  expect(state.run).toHaveBeenCalledWith("refresh");
  await page.getByRole("button", { name: "Sign out" }).click();
  expect(state.run).toHaveBeenCalledWith("sign-out");
});

import { RegistryContext } from "@effect/atom-react";
import {
  LIBRAOS_GATEWAY_INSTANCE_IDS,
  ProviderDriverKind,
  ProviderInstanceId,
  type LibraosGatewayAccount,
  type LibraosGatewayCredits,
  type LibraosGatewayPlans,
  type ServerProvider,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { Sidebar, SidebarFooter, SidebarProvider } from "../ui/sidebar";
import { TooltipProvider } from "../ui/tooltip";

const state = vi.hoisted(() => ({
  gateway: {
    environmentId: "env-1" as string | null,
    data: null as {
      connected: boolean;
      refusal: string | null;
      account: LibraosGatewayAccount | null;
    } | null,
    error: null as string | null,
  },
  credits: { data: null as LibraosGatewayCredits | null, error: null, isSuccess: true },
  plans: { data: null as LibraosGatewayPlans | null, error: null, isSuccess: true },
  openPage: vi.fn((_url: string) => {}),
  canChange: true,
  disconnect: vi.fn(),
  signInStart: vi.fn(),
  providersAtom: null as unknown,
  logout: vi.fn(),
  confirm: vi.fn(),
  canManage: true,
}));

vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: (() => state.canManage) as never,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => {
  const { serverEnvironment } = await import("../../state/server");
  const actual = await original();
  return {
    ...actual,
    useAtomCommand: ((atom: unknown, options?: never) =>
      atom === serverEnvironment.logoutProviderAuth
        ? state.logout
        : actual.useAtomCommand(atom as never, options)) as never,
  };
});
vi.mock(import("../../localApi"), async (original) => ({
  ...(await original()),
  ensureLocalApi: () => ({ dialogs: { confirm: state.confirm } }) as never,
}));

vi.mock("../../lib/libraosGatewayState", () => ({
  openLibraosSignInPage: state.openPage,
  useLibraosGateway: () => state.gateway,
  useLibraosCredits: () => state.credits,
  useLibraosPlans: () => state.plans,
  useLibraosGatewayCommands: () => ({
    canChange: state.canChange,
    disconnect: state.disconnect,
    signInStart: state.signInStart,
  }),
}));

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const providers = Atom.make<ReadonlyArray<ServerProvider>>([]).pipe(Atom.keepAlive);
  state.providersAtom = providers;
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      providersValueAtom: () => providers,
      configValueAtom: () => Atom.make(null),
    },
  } as typeof actual;
});

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { SidebarAccountChip } from "./SidebarAccountChip";

const agent = (
  instanceId: string,
  driver: string,
  displayName: string,
  auth: ServerProvider["auth"],
): ServerProvider => ({
  instanceId: ProviderInstanceId.make(instanceId),
  driver: ProviderDriverKind.make(driver),
  displayName,
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: auth.status === "authenticated" ? "ready" : "error",
  auth,
  setup: { canAuthenticate: true, canInstall: true },
  checkedAt: "2026-12-15T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
});

function setAgents(providers: ServerProvider[]) {
  state.logout.mockReset().mockResolvedValue({ _tag: "Success", value: {} });
  state.confirm.mockReset().mockResolvedValue(true);
  state.canManage = true;
  appAtomRegistry.set(
    state.providersAtom as Atom.Writable<ReadonlyArray<ServerProvider>>,
    providers,
  );
}

const ownerCredits: LibraosGatewayCredits = {
  availableUsd: 12.34,
  heldUsd: 0,
  enforced: true,
  amountsUsd: [10, 20, 50],
  creditsUrl: "https://console.libraos.com/credits",
  plan: { name: "Plus", overage: false },
};
const memberCredits: LibraosGatewayCredits = {
  member: true,
  admin: { name: null, email: "boss@example.com" },
  plan: { name: "Team", memberLimit: null },
};
const plansBody: LibraosGatewayPlans = {
  plans: [],
  current: null,
  manageUrl: "https://console.libraos.com/plans",
};

function signIn(
  account: LibraosGatewayAccount | null,
  credits: LibraosGatewayCredits | null,
  plans: LibraosGatewayPlans | null = plansBody,
) {
  state.gateway = {
    environmentId: "env-1",
    data: { connected: true, refusal: null, account },
    error: null,
  };
  state.credits = { data: credits, error: null, isSuccess: true };
  state.plans = { data: plans, error: null, isSuccess: true };
  state.openPage.mockClear();
  state.canChange = true;
  state.disconnect.mockReset().mockResolvedValue({ _tag: "Success", value: {} });
  setAgents([]);
  state.signInStart.mockReset().mockResolvedValue({
    _tag: "Success",
    value: { userCode: "ABCD-1234", verificationUriComplete: "https://console.example/device" },
  });
}

function signOut() {
  state.gateway = {
    environmentId: "env-1",
    data: { connected: false, refusal: null, account: null },
    error: null,
  };
  state.credits = { data: null, error: null, isSuccess: true };
  state.plans = { data: null, error: null, isSuccess: true };
  setAgents([]);
}

function Footer({ collapsed = false }: { readonly collapsed?: boolean }) {
  return (
    <RegistryContext.Provider value={appAtomRegistry}>
      <TooltipProvider>
        <SidebarProvider defaultOpen={!collapsed}>
          <Sidebar collapsible="icon">
            <SidebarFooter>
              <SidebarAccountChip />
            </SidebarFooter>
          </Sidebar>
        </SidebarProvider>
      </TooltipProvider>
    </RegistryContext.Provider>
  );
}

const chip = (name: string | RegExp) => page.getByRole("button", { name });

it("signed in as an owner, shows the email and plan, and its menu leads to the account, billing and Settings", async () => {
  await page.viewport(1280, 800);
  signIn({ email: "ada@example.com", workspace: "Ada's Lab" }, ownerCredits);
  await using screen = await render(<Footer />);
  const trigger = chip("LibraOS account: ada@example.com");
  await expect.element(trigger.getByText("ada@example.com", { exact: true })).toBeVisible();
  await expect.element(trigger.getByText("Plus", { exact: true })).toBeVisible();

  await trigger.click();
  const menu = page.getByRole("menu");
  await expect.element(menu.getByText("ada@example.com", { exact: true })).toBeVisible();
  await expect.element(menu.getByText("Ada's Lab · Owner", { exact: true })).toBeVisible();

  await page.getByRole("menuitem", { name: "Plans & billing" }).click();
  expect(state.openPage).toHaveBeenCalledExactlyOnceWith("https://console.libraos.com/plans");

  await trigger.click();
  await page.getByRole("menuitem", { name: "Account & credits" }).click();
  expect(screen.router?.state.location.pathname).toBe("/settings/account");
  expect(screen.router?.state.location.hash).toBe("libraos-credits");

  await trigger.click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  expect(screen.router?.state.location.pathname).toBe("/settings");
});

it("signed in as a team member, shows only the plan and offers no billing", async () => {
  await page.viewport(1280, 800);
  signIn({ email: "mo@example.com", workspace: "Boss Co" }, memberCredits, null);
  await using _screen = await render(<Footer />);
  const trigger = chip("LibraOS account: mo@example.com");
  await expect.element(trigger.getByText("mo@example.com", { exact: true })).toBeVisible();
  await expect.element(trigger.getByText("Team", { exact: true })).toBeVisible();
  expect(page.getByText(/paid by|boss@example\.com/i).all()).toHaveLength(0);

  await trigger.click();
  await expect
    .element(page.getByRole("menu").getByText("Boss Co · Member", { exact: true }))
    .toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Account & credits" })).toBeVisible();
  expect(page.getByRole("menuitem", { name: "Plans & billing" }).all()).toHaveLength(0);
});

it("names no role and offers no billing until the balance says whose key it is", async () => {
  await page.viewport(1280, 800);
  signIn({ email: "ada@example.com", workspace: "Ada's Lab" }, null, null);
  state.credits = { data: null, error: null, isSuccess: false };
  await using _screen = await render(<Footer />);
  await chip("LibraOS account: ada@example.com").click();
  await expect
    .element(page.getByRole("menu").getByText("Ada's Lab", { exact: true }))
    .toBeVisible();
  expect(page.getByText(/Owner|Member/).all()).toHaveLength(0);
  expect(page.getByRole("menuitem", { name: "Plans & billing" }).all()).toHaveLength(0);
});

it("signed out, offers Sign in to LibraOS, which opens the account card", async () => {
  await page.viewport(1280, 800);
  signOut();
  await using screen = await render(<Footer />);
  await chip("Sign in to LibraOS").click();
  expect(screen.router?.state.location.pathname).toBe("/settings/account");
  expect(screen.router?.state.location.hash).toBe("libraos-credits");
  expect(page.getByText(/@/).all()).toHaveLength(0);
});

it("speaks Chinese in a zh session", async () => {
  await page.viewport(1280, 800);
  signOut();
  {
    await using _screen = await render(<Footer />, { locale: "zh" });
    await expect.element(chip("登录 LibraOS")).toBeVisible();
  }
  signIn({ email: "mo@example.com", workspace: "Boss Co" }, memberCredits, null);
  await using _screen = await render(<Footer />, { locale: "zh" });
  await chip("LibraOS 账户：mo@example.com").click();
  await expect.element(page.getByText("Boss Co · 成员", { exact: true })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "账户与额度" })).toBeVisible();
});

it("shows nothing while the status is unread or no environment can read it", async () => {
  await page.viewport(1280, 800);
  state.gateway = { environmentId: "env-1", data: null, error: null };
  {
    await using screen = await render(<Footer />);
    expect(screen.getByRole("button").all()).toHaveLength(0);
  }
  state.gateway = { environmentId: null, data: null, error: null };
  await using screen = await render(<Footer />);
  expect(screen.getByRole("button").all()).toHaveLength(0);
});

it("collapsed, shows only the avatar, with the email in its tooltip", async () => {
  await page.viewport(1280, 800);
  signIn({ email: "ada@example.com", workspace: "" }, ownerCredits);
  await using _screen = await render(<Footer collapsed />);
  const trigger = chip("LibraOS account: ada@example.com");
  await expect.element(trigger).toBeVisible();
  await expect.element(trigger.getByText("ada@example.com")).not.toBeVisible();
  await expect.element(trigger.getByText("Plus")).not.toBeVisible();
  await expect.element(trigger.getByText("a", { exact: true })).toBeVisible();

  await trigger.getByText("a", { exact: true }).hover();
  await expect
    .poll(() => document.querySelector('[data-slot="tooltip-popup"]')?.textContent)
    .toBe("ada@example.com");
});

it("signs out from the menu by removing the key here, with nothing to approve in a browser", async () => {
  await page.viewport(1280, 800);
  signIn({ email: "ada@example.com", workspace: "Ada's Lab" }, ownerCredits);
  {
    await using _screen = await render(<Footer />);
    await chip("LibraOS account: ada@example.com").click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect.poll(() => state.disconnect.mock.calls.length).toBe(1);
    expect(state.signInStart).not.toHaveBeenCalled();
    expect(state.openPage).not.toHaveBeenCalled();
  }
  // Someone who can't change the account is offered no Sign out.
  state.canChange = false;
  await using _screen = await render(<Footer />);
  await chip("LibraOS account: ada@example.com").click();
  await expect.element(page.getByRole("menuitem", { name: "Settings" })).toBeVisible();
  expect(page.getByRole("menuitem", { name: "Sign out" }).all()).toHaveLength(0);
});

it("lists each agent's own account, signs out of it here and leads to sign-in and switching", async () => {
  await page.viewport(1280, 800);
  signIn({ email: "ada@example.com", workspace: "Ada's Lab" }, ownerCredits);
  setAgents([
    agent("claudeAgent", "claudeAgent", "Claude Code", {
      status: "authenticated",
      email: "ada@claude.example",
    }),
    agent("codex", "codex", "Codex", { status: "unauthenticated" }),
    // Runs on the LibraOS account, which the chip itself shows.
    agent(LIBRAOS_GATEWAY_INSTANCE_IDS.claude, "claudeAgent", "Claude · LibraOS", {
      status: "authenticated",
    }),
  ]);
  await using screen = await render(<Footer />);
  const trigger = chip("LibraOS account: ada@example.com");
  await trigger.click();
  const menu = page.getByRole("menu").first();
  await expect.element(menu.getByText("Agent accounts", { exact: true })).toBeVisible();
  const claude = page.getByRole("menuitem", {
    name: "Claude Code: signed in as ada@claude.example",
  });
  await expect.element(claude).toBeVisible();
  await expect
    .element(page.getByRole("menuitem", { name: "Codex: sign-in required" }))
    .toBeVisible();
  expect(menu.getByText("Claude · LibraOS").all()).toHaveLength(0);

  // The agent's Sign out, apart from LibraOS's, asks first and signs out through the provider.
  await claude.click();
  await expect.element(page.getByRole("menuitem", { name: "Change account" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Sign out", exact: true }).last().click();
  await expect.poll(() => state.logout.mock.calls.length).toBe(1);
  expect(state.confirm).toHaveBeenCalledOnce();
  expect(state.logout).toHaveBeenCalledWith({
    environmentId: "env-1",
    input: { instanceId: "claudeAgent" },
  });
  expect(state.disconnect).not.toHaveBeenCalled();

  await trigger.click();
  await page.getByRole("menuitem", { name: "Codex: sign-in required" }).click();
  expect(screen.router?.state.location.pathname).toBe("/settings/providers");
  expect(screen.router?.state.location.search).toMatchObject({
    environmentId: "env-1",
    instanceId: "codex",
  });

  await trigger.click();
  await page
    .getByRole("menuitem", { name: "Claude Code: signed in as ada@claude.example" })
    .click();
  await page.getByRole("menuitem", { name: "Change account" }).click();
  expect(screen.router?.state.location.search).toMatchObject({ instanceId: "claudeAgent" });
});

it("keeps an agent signed in when its sign-out is not confirmed or not allowed", async () => {
  await page.viewport(1280, 800);
  signIn({ email: "ada@example.com", workspace: "" }, ownerCredits);
  setAgents([agent("codex", "codex", "Codex", { status: "authenticated" })]);
  state.confirm.mockResolvedValue(false);
  {
    await using _screen = await render(<Footer />);
    await chip("LibraOS account: ada@example.com").click();
    await page.getByRole("menuitem", { name: "Codex: signed in" }).click();
    await expect.element(page.getByRole("menuitem", { name: "Change account" })).toBeVisible();
    await page.getByRole("menuitem", { name: "Sign out", exact: true }).last().click();
    await expect.poll(() => state.confirm.mock.calls.length).toBe(1);
    expect(state.logout).not.toHaveBeenCalled();
  }
  state.canManage = false;
  state.canChange = false;
  await using _screen = await render(<Footer />);
  await chip("LibraOS account: ada@example.com").click();
  await page.getByRole("menuitem", { name: "Codex: signed in" }).click();
  await expect.element(page.getByRole("menuitem", { name: "Change account" })).toBeVisible();
  expect(page.getByRole("menuitem", { name: "Sign out" }).all()).toHaveLength(0);
});

it("keeps the agents' accounts reachable when the Gateway check fails", async () => {
  await page.viewport(1280, 800);
  signOut();
  state.gateway = { environmentId: "env-1", data: null, error: "The environment request failed." };
  setAgents([agent("codex", "codex", "Codex", { status: "authenticated" })]);
  await using _screen = await render(<Footer />);
  await chip("Accounts").click();
  await page.getByRole("menuitem", { name: "Codex: signed in" }).click();
  await expect.element(page.getByRole("menuitem", { name: "Change account" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
  await expect.poll(() => state.logout.mock.calls.length).toBe(1);
});

it("signed out of LibraOS, still offers the agents' accounts beside LibraOS sign-in", async () => {
  await page.viewport(1280, 800);
  signOut();
  setAgents([agent("codex", "codex", "Codex", { status: "authenticated" })]);
  await using screen = await render(<Footer />);
  await chip("Accounts").click();
  await expect.element(page.getByRole("menuitem", { name: "Codex: signed in" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Sign in to LibraOS" }).click();
  expect(screen.router?.state.location.pathname).toBe("/settings/account");
});

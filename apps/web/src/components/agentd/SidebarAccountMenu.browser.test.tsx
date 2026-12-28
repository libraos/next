import { RegistryContext } from "@effect/atom-react";
import { AuthOrchestrationReadScope, AuthProvidersManageScope } from "@t3tools/contracts/auth";
import {
  LIBRAOS_GATEWAY_INSTANCE_IDS,
  type LibraosGatewayAccount,
  type LibraosGatewayCredits,
  type LibraosGatewayPlans,
} from "@t3tools/contracts/libraosGateway";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";

interface GatewayData {
  readonly connected: boolean;
  readonly refusal: string | null;
  readonly account: LibraosGatewayAccount | null;
}

const state = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const store = {
    gateway: { environmentId: "env-1" as string | null, data: null as GatewayData | null },
    set(environmentId: string | null, data: GatewayData | null) {
      store.gateway = { environmentId, data };
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    store,
    credits: { data: null as LibraosGatewayCredits | null, error: null, isSuccess: true },
    plans: { data: null as LibraosGatewayPlans | null, error: null, isSuccess: true },
    canChange: true,
    pullRequestsSupported: true,
    issuesSupported: true,
    openPage: vi.fn((_url: string) => {}),
    disconnect: vi.fn(),
    signInStart: vi.fn(),
    gatewayError: null as string | null,
    providersAtom: null as unknown,
    /** The scopes each environment's session grants; any other environment grants none. */
    grants: {} as Record<string, ReadonlyArray<string>>,
  };
});

vi.mock("../../lib/libraosGatewayState", async () => {
  const { useSyncExternalStore } = await import("react");
  const useLibraosGateway = () => {
    const gateway = useSyncExternalStore(state.store.subscribe, () => state.store.gateway);
    return { ...gateway, error: state.gatewayError };
  };
  return {
    openLibraosSignInPage: state.openPage,
    useLibraosGateway,
    useLibraosCredits: () => state.credits,
    useLibraosPlans: () => state.plans,
    useLibraosSignIn: () => ({ canChange: state.canChange, start: state.signInStart }),
    useLibraosGatewayCommands: () => ({
      canChange: state.canChange,
      // The real command reads the status again after; signed out is what that read returns.
      disconnect: async (...args: unknown[]) => {
        const result = await state.disconnect(...args);
        state.store.set("env-1", { connected: false, refusal: null, account: null });
        return result;
      },
    }),
  };
});

// From a Console without Teams (null): the menu is as it was before them.
const teams = vi.hoisted(() => ({
  accounts: null as ReadonlyArray<
    import("@t3tools/contracts/libraosTeams").LibraosTeamAccount
  > | null,
}));
vi.mock("../../lib/libraosTeamsState", () => ({
  useLibraosTeamAccounts: () => ({
    accounts: teams.accounts,
    current: teams.accounts?.find((account) => account.current) ?? null,
  }),
  useLibraosTeamsSummary: () => ({ data: null }),
  useSwitchLibraosTeam: () => ({ canSwitch: false, switching: null, switchTo: async () => false }),
}));

vi.mock("../../state/environments", () => ({
  usePullRequestsSupported: () => state.pullRequestsSupported,
  useIssuesSupported: () => state.issuesSupported,
  useEnvironment: () => ({ label: "Studio Mac" }),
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
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: ((environmentId: string | null, scope: string) =>
    environmentId !== null && (state.grants[environmentId] ?? []).includes(scope)) as never,
}));

import {
  Sidebar,
  SidebarFooter,
  SidebarMenu,
  SidebarProvider,
  SidebarTrigger,
} from "../ui/sidebar";
import { TooltipProvider } from "../ui/tooltip";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { SidebarAccountMenu } from "./SidebarAccountMenu";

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

const setAgents = (providers: ServerProvider[]) =>
  appAtomRegistry.set(
    state.providersAtom as Atom.Writable<ReadonlyArray<ServerProvider>>,
    providers,
  );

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
  refusal: string | null = null,
) {
  state.store.set("env-1", { connected: true, refusal, account });
  state.credits = { data: credits, error: null, isSuccess: true };
  state.plans = { data: plans, error: null, isSuccess: true };
}

function signOut() {
  state.store.set("env-1", { connected: false, refusal: null, account: null });
  state.credits = { data: null, error: null, isSuccess: true };
  state.plans = { data: null, error: null, isSuccess: true };
}

/** Each test starts wide, with nothing hidden, every permission, no Teams and no calls recorded. */
async function reset() {
  await page.viewport(1280, 800);
  teams.accounts = null;
  localStorage.removeItem("t3code.hiddenNavigationEntries");
  state.canChange = true;
  state.pullRequestsSupported = true;
  state.issuesSupported = true;
  state.openPage.mockClear();
  state.disconnect.mockReset().mockResolvedValue({ _tag: "Success", value: {} });
  state.signInStart.mockReset().mockResolvedValue(undefined);
  state.gatewayError = null;
  state.grants = { "env-1": [AuthOrchestrationReadScope, AuthProvidersManageScope] };
  setAgents([]);
}

function Footer() {
  return (
    <RegistryContext.Provider value={appAtomRegistry}>
      <TooltipProvider>
        <SidebarProvider>
          <SidebarTrigger />
          <Sidebar collapsible="offcanvas">
            <SidebarFooter>
              <SidebarMenu className="flex-row items-center">
                <SidebarAccountMenu />
              </SidebarMenu>
            </SidebarFooter>
          </Sidebar>
        </SidebarProvider>
      </TooltipProvider>
    </RegistryContext.Provider>
  );
}

const button = () => page.getByTestId("sidebar-account-button");
const heading = () => page.getByTestId("sidebar-account-heading");
const item = (name: string) => page.getByRole("menuitem", { name, exact: true });
const menuItemNames = () =>
  Array.from(document.querySelectorAll('[role="menuitem"]'), (node) => node.textContent);

it("signed in as an owner: initials and workspace, and a menu that names the account first", async () => {
  await reset();
  signIn({ email: "ada.lovelace@example.com", workspace: "Ada's Lab" }, ownerCredits);
  await using screen = await render(<Footer />);
  await expect.element(button()).toHaveTextContent("ALAda's Lab");
  await expect
    .element(page.getByRole("button", { name: "LibraOS account: ada.lovelace@example.com" }))
    .toBeVisible();

  await button().click();
  const menu = page.getByRole("menu");
  await expect.element(menu.getByText("LibraOS account", { exact: true })).toBeVisible();
  await expect.element(heading()).toHaveTextContent("ada.lovelace@example.com");
  await expect.element(menu.getByText("Ada's Lab · Owner", { exact: true })).toBeVisible();
  await expect.element(menu.getByText("Plan: Plus", { exact: true })).toBeVisible();
  expect(menuItemNames()).toEqual([
    "Plans",
    "Settings",
    "Pull requests",
    "Issues",
    "Usage",
    "Machines",
    "Sign out",
  ]);

  await item("Plans").click();
  expect(screen.router?.state.location.pathname).toBe("/settings/account");
  expect(screen.router?.state.location.hash).toBe("libraos-plans");
  expect(state.openPage).not.toHaveBeenCalled();

  for (const [name, pathname] of [
    ["Settings", "/settings/account"],
    ["Machines", "/machines"],
    ["Usage", "/usage"],
  ] as const) {
    await button().click();
    await item(name).click();
    expect(screen.router?.state.location.pathname).toBe(pathname);
  }
});

it("signed in as a team member: the team's workspace and plan, and no billing", async () => {
  await reset();
  signIn({ email: "mo@example.com", workspace: "Boss Co" }, memberCredits, null);
  await using _screen = await render(<Footer />);
  await expect.element(button()).toHaveTextContent("MOBoss Co");
  expect(page.getByText(/paid by|boss@example\.com/i).all()).toHaveLength(0);

  await button().click();
  await expect.element(heading()).toHaveTextContent("mo@example.com");
  await expect
    .element(page.getByRole("menu").getByText("Boss Co · Member", { exact: true }))
    .toBeVisible();
  await expect
    .element(page.getByRole("menu").getByText("Plan: Team", { exact: true }))
    .toBeVisible();
  await expect.element(item("Settings")).toBeVisible();
  expect(item("Plans").all()).toHaveLength(0);
  expect(page.getByText(/boss@example\.com/).all()).toHaveLength(0);
});

it("names no role and offers no billing until the balance says whose key it is", async () => {
  await reset();
  signIn({ email: "ada@example.com", workspace: "Ada's Lab" }, null, null);
  state.credits = { data: null, error: null, isSuccess: false };
  await using _screen = await render(<Footer />);
  await button().click();
  await expect
    .element(page.getByRole("menu").getByText("Ada's Lab", { exact: true }))
    .toBeVisible();
  expect(page.getByText(/Owner|Member/).all()).toHaveLength(0);
  expect(item("Plans").all()).toHaveLength(0);
});

it("signs out by removing the key here, and turns to signed out without a reload", async () => {
  await reset();
  signIn({ email: "jarod.zhao@example.com", workspace: "Nebula" }, ownerCredits);
  await using screen = await render(<Footer />);
  await expect.element(button()).toHaveTextContent("JZNebula");

  await button().click();
  await item("Sign out").click();
  await expect.poll(() => state.disconnect.mock.calls.length).toBe(1);
  expect(state.signInStart).not.toHaveBeenCalled();
  expect(state.openPage).not.toHaveBeenCalled();
  await expect.element(button()).toHaveTextContent("Not signed in");

  await button().click();
  await expect.element(heading()).toHaveTextContent("Not signed in to LibraOS");
  expect(item("Sign out").all()).toHaveLength(0);
  expect(item("Plans").all()).toHaveLength(0);
  await item("Sign in to LibraOS").click();
  expect(state.signInStart).toHaveBeenCalledOnce();
  expect(screen.router?.state.location.pathname).toBe("/settings/account");
  expect(screen.router?.state.location.hash).toBe("libraos-credits");
});

it("signed out: says so, and keeps Settings and the pages in the menu", async () => {
  await reset();
  signOut();
  await using _screen = await render(<Footer />);
  await expect.element(button()).toHaveTextContent("Not signed in");
  await expect
    .element(page.getByRole("button", { name: "Not signed in to LibraOS" }))
    .toBeVisible();
  await button().click();
  // The click returns before the menu's items are drawn.
  await expect
    .poll(menuItemNames)
    .toEqual(["Settings", "Pull requests", "Issues", "Usage", "Machines", "Sign in to LibraOS"]);
  expect(page.getByText(/@/).all()).toHaveLength(0);
});

it("offers no Sign out to someone who can't change the account", async () => {
  await reset();
  signIn({ email: "ada@example.com", workspace: "" }, ownerCredits);
  state.canChange = false;
  await using _screen = await render(<Footer />);
  await button().click();
  await expect.element(item("Settings")).toBeVisible();
  expect(item("Sign out").all()).toHaveLength(0);
});

it("a pasted key is named as one, and can be signed out", async () => {
  await reset();
  signIn(null, ownerCredits);
  await using _screen = await render(<Footer />);
  await expect.element(button()).toHaveTextContent("LibraOS API key");
  await button().click();
  await expect.element(heading()).toHaveTextContent("Connected with an API key");
  await expect.element(item("Sign out")).toBeVisible();
});

it("a key the Gateway refuses still names its account, and says it was rejected", async () => {
  await reset();
  signIn({ email: "ada@example.com", workspace: "" }, null, null, "revoked");
  await using _screen = await render(<Footer />);
  await expect.element(button()).toHaveTextContent("ADada");
  await button().click();
  await expect.element(page.getByText("Gateway key rejected")).toBeVisible();
  await expect.element(item("Sign out")).toBeVisible();
});

it("an ended sign-in says to sign in again, with the item that does it", async () => {
  await reset();
  const ended = "This API key is not valid. It may have been revoked or rotated.";
  signIn({ email: "ada@example.com", workspace: "" }, null, null, ended);
  state.signInStart.mockClear();
  {
    await using _screen = await render(<Footer />);
    await button().click();
    await expect
      .element(
        page.getByText("Your LibraOS sign-in has ended. Sign in again to use LibraOS models."),
      )
      .toBeVisible();
    expect(page.getByText(/key/i).all()).toHaveLength(0);
    await item("Sign in again").click();
    expect(state.signInStart).toHaveBeenCalledOnce();
  }
  // A pasted key never was a sign-in.
  signIn(null, null, null, ended);
  await using _screen = await render(<Footer />, { locale: "de" });
  await button().click();
  await expect
    .element(
      page.getByText(
        "LibraOS akzeptiert diesen API-Schlüssel nicht mehr. Melde dich an, um LibraOS-Modelle zu nutzen.",
      ),
    )
    .toBeVisible();
  await expect.element(item("Bei LibraOS anmelden")).toBeVisible();
});

it("keeps Settings and the pages where the account can't be read", async () => {
  await reset();
  state.store.set(null, null);
  {
    await using _screen = await render(<Footer />);
    await expect.element(button()).toHaveTextContent("Account");
    await button().click();
    await expect.element(heading()).toHaveTextContent("The LibraOS account can't be read here");
    await expect.element(item("Settings")).toBeVisible();
    expect(item("Sign in to LibraOS").all()).toHaveLength(0);
    expect(item("Sign out").all()).toHaveLength(0);
  }
  state.store.set("env-1", null);
  await using _screen = await render(<Footer />);
  await button().click();
  await expect.element(heading()).toHaveTextContent("Checking the LibraOS account…");
});

it("lists Pull requests, Issues and Usage only where supported and not hidden", async () => {
  await reset();
  signOut();
  state.pullRequestsSupported = false;
  localStorage.setItem("t3code.hiddenNavigationEntries", JSON.stringify(["issues", "usage"]));
  await using _screen = await render(<Footer />);
  await button().click();
  await expect.element(item("Settings")).toBeVisible();
  for (const name of ["Pull requests", "Issues", "Usage"]) {
    expect(item(name).all()).toHaveLength(0);
  }
  await expect.element(item("Machines")).toBeVisible();
});

it("works from the keyboard alone", async () => {
  await reset();
  signIn({ email: "ada@example.com", workspace: "Ada's Lab" }, ownerCredits);
  await using screen = await render(<Footer />);
  (button().element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(item("Settings")).toBeVisible();
  await expect.poll(() => document.activeElement?.getAttribute("role")).toBe("menuitem");
  // Down from wherever the menu put focus, to Machines.
  for (let step = 0; step < 12; step++) {
    if (document.activeElement?.textContent === "Machines") break;
    await userEvent.keyboard("{ArrowDown}");
  }
  expect(document.activeElement?.textContent).toBe("Machines");
  await userEvent.keyboard("{Enter}");
  expect(screen.router?.state.location.pathname).toBe("/machines");

  (button().element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(item("Settings")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(item("Settings")).not.toBeInTheDocument();
  expect(document.activeElement).toBe(button().element());
});

it("in a narrow window, opens from the sidebar sheet and closes it on the way to a page", async () => {
  await reset();
  await page.viewport(390, 844);
  setAgents([
    agent("claudeAgent", "claudeAgent", "Claude Code", {
      status: "authenticated",
      email: "ada@claude.example",
    }),
  ]);
  signIn(
    { email: "ada@example.com", workspace: "A workspace with a very long name indeed" },
    ownerCredits,
  );
  await using screen = await render(<Footer />);
  await page.getByRole("button", { name: "Toggle Sidebar" }).click();
  await expect.element(button()).toBeVisible();
  const box = (button().element() as HTMLElement).getBoundingClientRect();
  expect(box.right).toBeLessThanOrEqual(390);

  await button().click();
  await expect.element(heading()).toHaveTextContent("ada@example.com");
  const popup = (heading().element() as HTMLElement).closest('[role="menu"]')!;
  expect(popup.getBoundingClientRect().right).toBeLessThanOrEqual(390);
  // Agent accounts stay in Settings on a phone, as in the mobile apps.
  expect(page.getByText("Agent accounts", { exact: true }).all()).toHaveLength(0);
  await item("Settings").click();
  expect(screen.router?.state.location.pathname).toBe("/settings/account");
  // The sheet stays mounted while closed, so its window shortcuts keep working.
  await expect.element(button()).not.toBeVisible();
});

it("speaks Chinese in a zh session", async () => {
  await reset();
  signOut();
  {
    await using _screen = await render(<Footer />, { locale: "zh" });
    await expect.element(button()).toHaveTextContent("未登录");
    await button().click();
    await expect.element(heading()).toHaveTextContent("未登录 LibraOS");
    await expect.element(item("登录 LibraOS")).toBeVisible();
  }
  signIn({ email: "mo@example.com", workspace: "Boss Co" }, memberCredits, null);
  await using _screen = await render(<Footer />, { locale: "zh" });
  await page.getByRole("button", { name: "LibraOS 账户：mo@example.com" }).click();
  await expect.element(page.getByText("Boss Co · 成员", { exact: true })).toBeVisible();
  await expect.element(item("机器")).toBeVisible();
  await expect.element(item("退出登录")).toBeVisible();
  await expect.element(item("设置")).toBeVisible();
  await expect.poll(menuItemNames).toEqual(expect.arrayContaining(["PR", "问题", "用量", "机器"]));
});

it("names the Team and the role in Chinese, and that a billing-only account uses no models", async () => {
  await reset();
  signIn({ email: "inv@example.com", workspace: "Acme" }, ownerCredits);
  const account = (
    accountId: string,
    name: string,
    role: "owner" | "viewer",
    group: "own" | "managed" | "viewer",
    current = false,
  ) => ({
    accountId,
    name,
    role,
    group,
    billingOnly: group === "managed",
    canUseModels: group === "own",
    plan: "Team",
    status: "ok" as const,
    current,
  });
  teams.accounts = [
    account("a1", "Lab", "owner", "own"),
    account("a2", "Acme", "owner", "managed"),
    account("a3", "Beta", "viewer", "viewer", true),
  ];
  await using _screen = await render(<Footer />, { locale: "zh" });
  expect(button().element().textContent).toContain("Beta · 查看者");
  expect(button().element().textContent).toContain("3 个团队");
  await button().click();
  const menu = page.getByRole("menu");
  await expect.element(menu.getByText("你管理的团队")).toBeVisible();
  await expect.element(menu.getByText("你查看的团队")).toBeVisible();
  await expect.element(menu.getByText("这个账户不使用 LibraOS 模型")).toBeVisible();
  await expect.element(item("全部团队")).toBeVisible();
  // Viewing Beta: a new team is opened from the person's own account.
  expect(item("新建团队").all()).toHaveLength(0);
  expect(item("邀请成员").all()).toHaveLength(0);
});

it("never says who pays for a member's models (core#2010)", async () => {
  await reset();
  signIn({ email: "mo@example.com", workspace: "Boss Co" }, ownerCredits);
  teams.accounts = [
    {
      accountId: "a1",
      name: "boss@example.com",
      role: "member",
      group: "member",
      billingOnly: false,
      canUseModels: true,
      plan: "Team",
      status: "ok" as const,
      current: true,
    },
  ];
  await using _screen = await render(<Footer />);
  await button().click();
  const menu = page.getByRole("menu");
  await expect.element(menu.getByText("Your team")).toBeVisible();
  expect(menu.getByText(/billed to|paid by|pays/i).all()).toHaveLength(0);
  expect(menu.getByText("This account doesn't use LibraOS models").all()).toHaveLength(0);
});

const ACCOUNT_ACTIONS = /^(sign in|sign out|change account|show emails|hide emails)$/i;

it("lists each agent's status by kind, and no account, name or action", async () => {
  await reset();
  // env-2's grant is one the menu must not consult.
  state.grants = {
    "env-1": [AuthOrchestrationReadScope],
    "env-2": [AuthOrchestrationReadScope, AuthProvidersManageScope],
  };
  signIn({ email: "ada@example.com", workspace: "" }, ownerCredits);
  setAgents([
    agent("claudeAgent", "claudeAgent", "Claude Code", {
      status: "authenticated",
      email: "ada.lovelace@claude.example",
    }),
    agent("codex", "codex", "Codex", { status: "unauthenticated" }),
    agent("opencode", "opencode", "OpenCode", { status: "unknown" }),
    // Codex with a cached ChatGPT login while a configured endpoint's key is what it sends.
    agent("codexHub", "codex", "Codex Hub", {
      status: "authenticated",
      email: "cached@chatgpt.example",
      endpoint: "https://hub.example.com",
    }),
    agent("claudeKey", "claudeAgent", "Claude Key", {
      status: "authenticated",
      type: "apiKey",
      label: "Claude API Key",
    }),
    // The Add ChatGPT account dialog saves the typed account name as the display name.
    agent("codex_alice", "codex", "ChatGPT - alice@example.com", { status: "authenticated" }),
    // Runs on the LibraOS account, which the menu already names.
    agent(LIBRAOS_GATEWAY_INSTANCE_IDS.claude, "claudeAgent", "Claude · LibraOS", {
      status: "authenticated",
    }),
  ]);
  await using screen = await render(<Footer />);
  await button().click();
  await expect.element(page.getByText("Agent accounts", { exact: true })).toBeVisible();
  for (const [name, status] of [
    ["Claude 1", "Signed in"],
    ["Codex 1", "Signed out"],
    ["OpenCode", "Sign-in status unknown"],
    ["Codex 2", "Uses a configured key or endpoint"],
    ["Claude 2", "Uses a configured key or endpoint"],
    ["Codex 3", "Signed in"],
  ]) {
    const row = item(`${name}: ${status}`);
    await expect.element(row).toHaveTextContent(`${name}${status}`);
    await expect.element(row).toHaveAttribute("aria-disabled", "true");
  }
  expect(page.getByText("Claude · LibraOS").all()).toHaveLength(0);

  const group = (
    page.getByText("Agent accounts", { exact: true }).element() as HTMLElement
  ).closest('[role="group"]') as HTMLElement;
  const menu = group.closest('[role="menu"]') as HTMLElement;
  const ariaLabels = [...menu.querySelectorAll("[aria-label]")]
    .map((element) => element.getAttribute("aria-label"))
    .join("\n");
  for (const text of [menu.textContent ?? "", ariaLabels]) {
    expect(text).not.toContain("alice@example.com");
    expect(text).not.toContain("ChatGPT");
    expect(text).not.toContain("Codex Hub");
  }
  expect(group.textContent).not.toMatch(/@/);
  expect(group.textContent).not.toContain("Claude API Key");
  const actions = [...group.querySelectorAll('[role="menuitem"]')].filter((element) =>
    ACCOUNT_ACTIONS.test(element.textContent?.trim() ?? ""),
  );
  expect(actions).toHaveLength(0);

  await item("Manage agent accounts in Settings").click();
  expect(screen.router?.state.location.pathname).toBe("/settings/providers");
  expect(screen.router?.state.location.search).toMatchObject({ environmentId: "env-1" });
});

it("keeps the agents' status reachable when the Gateway check fails", async () => {
  await reset();
  state.gatewayError = "The environment request failed.";
  state.store.set("env-1", null);
  setAgents([agent("codex", "codex", "Codex", { status: "authenticated" })]);
  await using _screen = await render(<Footer />);
  await button().click();
  await expect.element(item("Codex: Signed in")).toBeVisible();
  await expect.element(item("Manage agent accounts in Settings")).toBeVisible();
});

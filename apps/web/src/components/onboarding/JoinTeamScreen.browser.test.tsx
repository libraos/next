import { AgentdCommandError, type AgentdCommandOutput } from "@t3tools/contracts/agentd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";

import { act, render, stubGlobal } from "../../../test/render";
import { startMainAppLocationTracking, useCloseAppModal } from "../sidebar/mainAppLocation";
import { JoinTeamScreen } from "./JoinTeamScreen";

const { runJoin, startSignIn } = vi.hoisted(() => ({ runJoin: vi.fn(), startSignIn: vi.fn() }));

vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: () => EnvironmentId.make("primary"),
}));

vi.mock("../../lib/libraosGatewayState", async (original) => ({
  ...(await original<typeof import("../../lib/libraosGatewayState")>()),
  useLibraosSignIn: () => ({ canChange: true, start: startSignIn }),
}));

vi.mock(import("../../lib/agentdState"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const Effect = await import("effect/Effect");
  const allowed = Atom.make(true);
  return {
    ...actual,
    agentdEnvironment: {
      ...actual.agentdEnvironment,
      joinTeam: {
        ...actual.agentdEnvironment.joinTeam,
        permissionAtom: () => allowed,
        // The command runs as an Effect; the test settles it with a promise.
        run: (_registry, target) =>
          Effect.tryPromise({
            try: () => runJoin(target) as Promise<AgentdCommandOutput>,
            catch: (error) => error as AgentdCommandError,
          }),
      },
    },
  };
});

it("clears the invite immediately, shows the refusal, and confirms a successful retry", async () => {
  const expiredTicket = "adt_0123456789abcdef";
  const freshTicket = "adt_fixtureABCD12345";
  const pending = Promise.withResolvers<AgentdCommandOutput>();
  runJoin.mockReset().mockReturnValueOnce(pending.promise).mockResolvedValueOnce({
    output:
      "joined https://team.example as device dvc_new (cli, person Mira Chen), protocol 3; credential in /agentd/device (mode 600), never shown",
  });
  await using screen = await render(<JoinTeamScreen />, { router: "/welcome?screen=team" });
  using warn = vi.spyOn(console, "warn");
  const input = screen.getByLabelText("Engine invitation link");
  const submit = screen.getByRole("button", { name: "Connect" });

  await input.fill("not an invitation");
  await submit.click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Paste a complete LibraOS Engine team invitation link.");
  await input.fill("http://team.example/?ticket=adt_0123456789abcdef");
  await submit.click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent(
      "Use an HTTPS invitation link. HTTP is only allowed for a server on this computer.",
    );
  await input.fill("https://team.example/login?invite=abc123");
  await submit.click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent(
      "This link must contain one valid LibraOS Engine device ticket. Ask your team for a new link.",
    );
  expect(runJoin).not.toHaveBeenCalled();
  await input.fill("http://127.0.0.1:21490/?ticket=adt_0123456789abcdef");
  await expect
    .element(
      screen.getByText(
        "This connection is not encrypted. Join only if you trust the local server.",
      ),
    )
    .toBeVisible();

  await input.fill("https://team.example/join?ticket=adt_0123456789abcdef");
  await expect.element(screen.getByText("Team server: team.example")).toBeVisible();
  await submit.click();
  await expect.element(input).toHaveValue("");
  await expect.element(screen.getByRole("button", { name: "Connecting…" })).toBeDisabled();
  expect(runJoin).toHaveBeenCalledWith({
    environmentId: "primary",
    input: { server: "https://team.example", ticket: expiredTicket },
  });
  expect(screen.router?.state.location.href).toBe("/welcome?screen=team");

  await act(() => {
    pending.reject(
      new AgentdCommandError({
        message: `Ticket ${expiredTicket} expired.\nAsk your team for a new invitation.`,
        notSetUp: false,
      }),
    );
  });
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Ticket [redacted] expired. Ask your team for a new invitation.");
  expect(warn).not.toHaveBeenCalledWith(
    "[atom-command] environment-data:agentd:join-team failed",
    expect.anything(),
  );

  await input.fill("https://team.example/#ticket=adt_fixtureABCD12345");
  await submit.click();
  await expect.element(screen.getByText("Joined the team at team.example.")).toBeVisible();
  await expect.element(screen.getByText("You joined as Mira Chen.")).toBeVisible();
  await expect.element(input).not.toBeInTheDocument();
  expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(expiredTicket);
  expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(freshTicket);
  await screen.getByRole("link", { name: "Done" }).click();
  await vi.waitFor(() => expect(screen.router?.state.location.href).toBe("/welcome"));
});

it("sends a LibraOS Team invitation from Console to the browser and LibraOS sign-in", async () => {
  const invite = "https://console.libraos.com/team/join?token=tok_0123456789abcdef&ws=acme";
  const guidance =
    "This is a LibraOS Team invitation. Open it in your browser to join the team, then sign in to LibraOS here with the invited email.";
  runJoin.mockReset();
  startSignIn.mockReset();
  await using screen = await render(<JoinTeamScreen />, { router: "/welcome?screen=team" });
  await expect
    .element(screen.getByRole("heading", { name: "Connect to an Engine team server" }))
    .toBeVisible();
  await expect
    .element(
      screen.getByText(
        "For self-hosted LibraOS Engine team servers. Invited to a LibraOS Team? Accept the email invite, then sign in with LibraOS.",
      ),
    )
    .toBeVisible();
  const input = screen.getByLabelText("Engine invitation link");

  await input.fill(invite);
  await expect.element(screen.getByText(guidance)).toBeVisible();
  await screen.getByRole("button", { name: "Connect" }).click();
  await expect.element(input).toHaveValue("");
  await expect.element(screen.getByText(guidance)).toBeVisible();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("link", { name: "Open in browser" }))
    .toHaveAttribute("href", invite);
  await screen.getByRole("button", { name: "Sign in to LibraOS" }).click();
  expect(startSignIn).toHaveBeenCalledOnce();
  expect(runJoin).not.toHaveBeenCalled();
  expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain("tok_");

  // An Engine invitation pasted next still joins its server.
  runJoin.mockResolvedValueOnce({
    output:
      "joined https://team.example as device dvc_new (cli, person Mira Chen), protocol 3; credential in /agentd/device (mode 600), never shown",
  });
  await input.fill("https://team.example/join?ticket=adt_0123456789abcdef");
  await expect.element(screen.getByText(guidance)).not.toBeInTheDocument();
  await expect.element(screen.getByText("Team server: team.example")).toBeVisible();
  await screen.getByRole("button", { name: "Connect" }).click();
  await expect.element(screen.getByText("Joined the team at team.example.")).toBeVisible();
  expect(runJoin).toHaveBeenCalledWith({
    environmentId: "primary",
    input: { server: "https://team.example", ticket: "adt_0123456789abcdef" },
  });
});

it("on the Linux desktop, keeps a Console invitation's token away from the system browser launcher", async () => {
  const invite = "https://console.libraos.com/team/join?token=tok_0123456789abcdef";
  const openExternal = vi.fn().mockResolvedValue(true);
  startSignIn.mockReset();
  using _desktop = stubGlobal("desktopBridge", { getClientPlatform: () => "linux", openExternal });
  await using screen = await render(<JoinTeamScreen />, { router: "/welcome?screen=team" });

  await screen.getByLabelText("Engine invitation link").fill(invite);
  await expect
    .element(
      screen.getByText(
        "This is a LibraOS Team invitation. Open the link from your invitation email in your browser to join the team, then sign in to LibraOS here with the invited email.",
      ),
    )
    .toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Open in browser" }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Sign in to LibraOS" }).click();
  expect(startSignIn).toHaveBeenCalledOnce();
  expect(openExternal).not.toHaveBeenCalled();
});

it("on the macOS desktop, still opens a Console invitation in the browser", async () => {
  const invite = "https://console.libraos.com/team/join?token=tok_0123456789abcdef";
  using _desktop = stubGlobal("desktopBridge", { getClientPlatform: () => "darwin" });
  await using screen = await render(<JoinTeamScreen />, { router: "/welcome?screen=team" });

  await screen.getByLabelText("Engine invitation link").fill(invite);
  await expect
    .element(screen.getByRole("link", { name: "Open in browser" }))
    .toHaveAttribute("href", invite);
});

function JoinTeamOverSettings() {
  const closeAppModal = useCloseAppModal();
  return (
    <>
      <JoinTeamScreen />
      <button type="button" onClick={() => void closeAppModal()}>
        Close Settings
      </button>
    </>
  );
}

it("opened from Settings, Back and Done lead to Settings, which closes onto the page beneath", async () => {
  runJoin.mockReset().mockResolvedValue({
    output:
      "joined https://team.example as device dvc_new (cli, person Mira Chen), protocol 3; credential in /agentd/device (mode 600), never shown",
  });
  const threadPath = "/environment-one/thread-one";
  await using screen = await render(<JoinTeamOverSettings />, { router: "/" });
  const router = screen.router!;
  using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };
  // The tracker records once the router resolves each page.
  const visit = async (href: string) => {
    await router.navigate({ href });
    await vi.waitFor(() => expect(router.state.resolvedLocation?.href).toBe(href));
  };
  const leaveThroughSettings = async (exit: string) => {
    await visit("/settings/providers");
    await visit("/welcome?screen=team&from=%2Fsettings%2Fproviders");
    if (exit === "Done") {
      await screen
        .getByLabelText("Engine invitation link")
        .fill("https://team.example/join?ticket=adt_0123456789abcdef");
      await screen.getByRole("button", { name: "Connect" }).click();
    }
    await screen.getByRole("link", { name: exit }).click();
    await vi.waitFor(() => expect(router.state.location.href).toBe("/settings/providers"));
    await screen.getByRole("button", { name: "Close Settings" }).click();
    await vi.waitFor(() => expect(router.state.location.href).toBe(threadPath));
  };

  await visit(threadPath);
  await leaveThroughSettings("Back");
  await leaveThroughSettings("Done");
});

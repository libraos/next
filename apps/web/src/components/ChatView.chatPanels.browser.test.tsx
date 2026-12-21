import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ProjectId, ThreadId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent, type Locator } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";

// The socket is the only fake layer; see test/appScenarios.renders.tsx.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

// Its own file: the shell a file's first test loads stays, and this test needs the scratch project in it.
it("a chat shows the conversation only, a project session shows its panels", async () => {
  await page.viewport(1920, 1000);
  const scratchProjectId = ProjectId.make("project-scratch");
  const chatThread = {
    ...threadWithHistory("scratch-chat-panels", 1),
    projectId: scratchProjectId,
  };
  const codeThread = threadWithHistory("code-session-panels", 1);
  using _environment = installFakeEnvironment([chatThread, codeThread], {
    extraProjects: [{ id: scratchProjectId, title: "scratch" }],
    scratchWorkspaceRoot: "/workspace/scratch",
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    panelAnimationDurationMs: 0,
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${chatThread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  const composer = page.getByRole("textbox", { name: `Message ${chatThread.title}` });
  const toggle = page.getByRole("button", { name: "Toggle right panel", exact: true });
  const terminalToggle = page.getByRole("button", { name: "Toggle terminal drawer" });
  const terminal = page.getByRole("region", { name: "Terminal", exact: true });
  const panel = page.getByRole("region", { name: /^Workspace panel/ });
  const details = page.getByRole("region", { name: "Thread details", exact: true });
  await expect.element(composer).toBeVisible();
  for (const hidden of [toggle, terminalToggle, details]) {
    await expect.element(hidden).not.toBeInTheDocument();
  }
  await userEvent.click(composer);
  await userEvent.keyboard("{ControlOrMeta>}j{/ControlOrMeta}");
  await userEvent.keyboard("{ControlOrMeta>}d{/ControlOrMeta}");
  await userEvent.keyboard("{ControlOrMeta>}{Alt>}b{/Alt}{/ControlOrMeta}");
  for (const hidden of [panel, terminal, toggle, terminalToggle]) {
    await expect.element(hidden).not.toBeInTheDocument();
  }

  // AgentD's background tasks stay reachable from a chat.
  await act(() =>
    useRightPanelStore
      .getState()
      .open(scopeThreadRef(ENVIRONMENT_ID, chatThread.id), "background-tasks"),
  );
  await expect
    .element(page.getByRole("region", { name: /^Workspace panel: Background tasks/ }))
    .toBeVisible();

  // So does a file one of its links opens.
  await act(() =>
    useRightPanelStore
      .getState()
      .openFile(scopeThreadRef(ENVIRONMENT_ID, chatThread.id), "poster.png"),
  );
  await expect
    .element(page.getByRole("region", { name: /^Workspace panel: poster\.png/ }))
    .toBeVisible();

  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: codeThread.id },
    }),
  );
  await expect.element(toggle).toBeVisible();
  await expect.element(terminalToggle).toBeVisible();
  await expect.element(details).toBeVisible();
  await userEvent.click(page.getByRole("textbox", { name: `Message ${codeThread.title}` }));
  await userEvent.keyboard("{ControlOrMeta>}j{/ControlOrMeta}");
  await expect.element(terminal).toBeVisible();
});

const box = (rect: DOMRect) =>
  `${Math.round(rect.left)}..${Math.round(rect.right)} × ${Math.round(rect.top)}..${Math.round(rect.bottom)}`;

/**
 * The composer stays out of an inline details card's column, which the card can fill to the
 * canvas's bottom, and nothing covers its buttons.
 */
function expectComposerClearOfDetailsCard() {
  const stack = document.querySelector<HTMLElement>('[data-chat-composer-stack="true"]');
  expect(stack).not.toBeNull();
  const composer = stack!.getBoundingClientRect();
  const card = document.querySelector<HTMLElement>('[data-thread-details-panel="inline"]');
  if (card) {
    const cardBox = card.getBoundingClientRect();
    expect(
      composer.right <= cardBox.left,
      `composer ${box(composer)} runs ${Math.round(composer.right - cardBox.left)}px under the details card ${box(cardBox)}`,
    ).toBe(true);
  }
  const covered = Array.from(stack!.querySelectorAll<HTMLElement>("button"))
    // The controls bar keeps controls that do not fit in the layout, hidden, to measure them.
    .filter(
      (button) =>
        button.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
        !button.closest("[inert]"),
    )
    .flatMap((button) => {
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      // A disabled button takes no pointer events, so its wrapper is what the press reaches.
      return hit && (button.contains(hit) || hit.contains(button))
        ? []
        : [
            `${button.getAttribute("aria-label") ?? button.textContent} at ${box(rect)} under ${
              hit?.closest("[data-thread-details-panel]") ? "the details card" : hit?.outerHTML
            }`,
          ];
    });
  expect(covered).toEqual([]);
}

it.each([
  // Too narrow beside the sidebar for an inline card, so it falls back to the popover.
  { width: 1024, height: 700, sessionCard: "popover" },
  // Just wide enough for an inline card beside the chat's minimum width.
  { width: 1280, height: 800, sessionCard: null },
  { width: 1440, height: 900, sessionCard: "inline" },
] as const)(
  "the composer stays clear of the open details card at $width×$height",
  async ({ width, height, sessionCard }) => {
    await page.viewport(width, height);
    const scratchProjectId = ProjectId.make("project-scratch");
    const chatThread = { ...threadWithHistory("scratch-lane", 2), projectId: scratchProjectId };
    const codeThread = threadWithHistory("code-lane", 2);
    using _environment = installFakeEnvironment([chatThread, codeThread], {
      extraProjects: [{ id: scratchProjectId, title: "scratch" }],
      scratchWorkspaceRoot: "/workspace/scratch",
    });
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
      panelAnimationDurationMs: 0,
    });
    const chatDraft = DraftId.make(`draft-lane-chat-${width}`);
    const codeDraft = DraftId.make(`draft-lane-code-${width}`);
    const drafts = useComposerDraftStore.getState();
    drafts.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, scratchProjectId), chatDraft, {
      threadId: ThreadId.make(`thread-lane-chat-${width}`),
    });
    drafts.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), codeDraft, {
      threadId: ThreadId.make(`thread-lane-code-${width}`),
    });
    // Mounted at its viewport, so the canvas has measured it before the first check.
    const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${chatDraft}`] }));
    await router.load();
    await using _app = await render(<AppRoot router={router} />, {
      // AppRoot brings its own router.
      router: false,
    });
    const views: ReadonlyArray<readonly [href: string, ready: Locator]> = [
      // A new thread with no project: the centred hero composer.
      [`/draft/${chatDraft}`, page.getByRole("heading", { name: "What should we work on?" })],
      // The same with messages: the composer docks at the bottom.
      [
        `/${ENVIRONMENT_ID}/${chatThread.id}`,
        page.getByRole("textbox", { name: `Message ${chatThread.title}` }),
      ],
      [`/draft/${codeDraft}`, page.getByRole("heading", { name: /What should we build in/ })],
      [
        `/${ENVIRONMENT_ID}/${codeThread.id}`,
        page.getByRole("textbox", { name: `Message ${codeThread.title}` }),
      ],
    ];
    for (const [href, ready] of views) {
      await act(() => router.history.push(href));
      await expect.element(ready).toBeVisible();
      await vi.waitFor(expectComposerClearOfDetailsCard);
    }
    // The card is open in the project session, inline where the canvas has room for it.
    if (sessionCard !== null) {
      expect(
        document
          .querySelector("[data-thread-details-panel]")
          ?.getAttribute("data-thread-details-panel") ?? "popover",
      ).toBe(sessionCard);
    }
  },
);

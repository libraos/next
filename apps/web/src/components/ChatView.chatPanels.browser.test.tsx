import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent, type Locator } from "vite-plus/test/browser";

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
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  publishFolderSyncs,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { fakeFolderSync, folderSave, folderState, folderWaiting } from "../../test/fakeFolderSync";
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
    acceptCommands: true,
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

  // A side chat shows beside the chat, and closing its tab closes the panel again.
  await userEvent.click(composer);
  await cdp().send("Input.insertText", { text: "/btw what is 2+2?" });
  await userEvent.keyboard("{Enter}");
  await expect.element(panel).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Side chat", exact: true })).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Close Side chat", exact: true }));
  await expect.element(panel).not.toBeInTheDocument();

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

const CLIENT_DOCS = ProjectId.make("project-client-docs");
const DOCS_COPY = { environmentId: ENVIRONMENT_ID, projectId: ProjectId.make("project-copy") };

/** A chat of two turns in the copy of a folder outside Git, on this computer's own fake server. */
async function folderChat(name: string, folder: Parameters<typeof folderState>[2] = {}) {
  await page.viewport(1280, 900);
  const history = threadWithHistory(name, 2);
  const chat = {
    ...history,
    projectId: DOCS_COPY.projectId,
    items: history.items.map((item) =>
      item.type === "assistant_message"
        ? { ...item, text: "Done, see [the offer](/workspace/copies/client-docs/offer/new.docx)." }
        : item,
    ),
  };
  await using stack = new AsyncDisposableStack();
  stack.use(
    installFakeEnvironment([chat], {
      acceptCommands: true,
      availableEditors: ["file-manager"],
      extraProjects: [
        { id: CLIENT_DOCS, title: "client-docs" },
        { id: DOCS_COPY.projectId, title: "copies/client-docs" },
      ],
    }),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const state = folderState(CLIENT_DOCS, DOCS_COPY, folder);
  const server = stack.use(fakeFolderSync([state]));
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${chat.id}`] }),
  );
  await router.load();
  // AppRoot brings its own router.
  stack.use(await render(<AppRoot router={router} />, { router: false }));
  const composer = page.getByRole("textbox", { name: `Message ${chat.title}` });
  await expect.element(composer).toBeVisible();
  const mounted = stack.move();
  return {
    server,
    state,
    router,
    composer,
    send: async (text: string) => {
      await userEvent.click(composer);
      await cdp().send("Input.insertText", { text });
      await expect.element(composer).toHaveTextContent(text);
      await userEvent.keyboard("{Enter}");
    },
    sent: () =>
      dispatchedCommands().flatMap((command) =>
        command.type === "message.dispatch" ? [command.text] : [],
      ),
    turn: (index: number) => ({
      threadId: chat.id,
      runId: RunId.make(`${name}-run-${index}`),
    }),
    [Symbol.asyncDispose]: () => mounted.disposeAsync(),
  };
}

it("says under a reply what it saved into the folder, and Undo asks before it takes back an edited file (core#2185)", async () => {
  await using chat = await folderChat("folder-saved");
  await act(() =>
    chat.server.set({
      ...chat.state,
      saves: [
        folderSave("first", {
          turns: [chat.turn(0)],
          files: [
            { path: "quote.txt", change: "changed" },
            { path: "offer/new.docx", change: "new" },
            { path: "stock (from Cloud).csv", change: "beside", of: "stock.csv" },
          ],
          filesTotal: 5,
        }),
      ],
    }),
  );
  const line = page.getByText("Saved 4 files to client-docs");
  await expect.element(line).toBeVisible();
  // Under the first reply, before the second question.
  const question = page.getByText("folder-saved: question 1").first().element();
  expect(line.element().compareDocumentPosition(question)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  await expect
    .element(page.getByText(/stock\.csv was changed here and in Cloud, so yours is untouched/))
    .toBeVisible();
  // A file opens from the folder here, and a file link in the reply does too.
  const opened: unknown[] = [];
  using _open = answerRpc(WS_METHODS.shellOpenInEditor, ({ cwd }: { readonly cwd: string }) =>
    Effect.sync(() => {
      opened.push(cwd);
    }),
  );
  await page.getByRole("button", { name: "Open offer/new.docx on this computer" }).click();
  await vi.waitFor(() => expect(opened).toEqual(["/home/me/client-docs/offer/new.docx"]));
  await page
    .getByText("the offer")
    .first()
    .click({ modifiers: ["ControlOrMeta"] });
  await vi.waitFor(() => expect(opened).toHaveLength(2));
  expect(opened[1]).toBe("/home/me/client-docs/offer/new.docx");

  // The server asks again when a file changes while the question is open.
  let edited = ["quote.txt"];
  chat.server.control.undone = (input) =>
    input.edited !== "ask" && input.asked === `versions of ${edited.join()}`
      ? { kind: "undone", files: ["stock (from Cloud).csv"], left: edited, waiting: [] }
      : { kind: "asks", edited, asked: `versions of ${edited.join()}` };
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.element(page.getByText(/^You changed quote\.txt since/)).toBeVisible();
  edited = ["quote.txt", "offer/new.docx", "a.txt", "b.txt"];
  await page.getByRole("button", { name: "Put it back" }).click();
  // Each file it would replace is named, and why it asks once more.
  await expect
    .element(page.getByText(/^You changed quote\.txt, offer\/new\.docx, a\.txt, and b\.txt since/))
    .toBeVisible();
  await expect.element(page.getByText(/^Nothing was undone yet/)).toBeVisible();
  await page.getByRole("button", { name: "Undo only the others" }).click();
  await expect.element(page.getByText(/^Left as you edited it: quote\.txt/)).toBeVisible();
  await expect.element(page.getByText(/^Nothing was undone yet/)).not.toBeInTheDocument();
  const save = { folderId: chat.state.folderId, saveId: "first" };
  expect(chat.server.undos).toEqual([
    { ...save, edited: "ask" },
    { ...save, edited: "replace", asked: "versions of quote.txt" },
    { ...save, edited: "leave", asked: "versions of quote.txt,offer/new.docx,a.txt,b.txt" },
  ]);
});

it("asks before it deletes a file here that was deleted in Cloud, and names a file that is open elsewhere (core#2185)", async () => {
  await using chat = await folderChat("folder-deleted");
  const deleted = (version: string) => (path: string) => ({
    path,
    version,
    turns: [chat.turn(1)],
  });
  await act(() =>
    chat.server.set({
      ...chat.state,
      deletions: ["old.txt", "a.txt", "b.txt", "c.txt"].map(deleted("1")),
      status: folderWaiting("file_open", ["quote.docx"]),
    }),
  );
  // Each file it would delete is named.
  await expect
    .element(
      page.getByText(
        /^old\.txt, a\.txt, b\.txt, and c\.txt were deleted in Cloud and are still in client-docs/,
      ),
    )
    .toBeVisible();
  await expect.element(page.getByText(/^quote\.docx is open in another program/)).toBeVisible();
  // One of them was edited and deleted anew while the person decided.
  chat.server.control.answered = ({ paths }) => {
    chat.server.set({ ...chat.state, deletions: ["old.txt"].map(deleted("2")) });
    return { deleted: paths.slice(1), kept: [], waiting: [], newer: ["old.txt"] };
  };
  await page.getByRole("button", { name: "Delete here too" }).click();
  await expect.element(page.getByText(/^Not done yet: old\.txt\. Cloud changed/)).toBeVisible();
  await expect
    .element(page.getByText(/^old\.txt was deleted in Cloud and is still in client-docs/))
    .toBeVisible();
  await page.getByRole("button", { name: "Delete here too" }).click();
  const answer = { folderId: chat.state.folderId, answer: "delete" };
  await vi.waitFor(() =>
    expect(chat.server.deletions).toEqual([
      {
        ...answer,
        paths: ["old.txt", "a.txt", "b.txt", "c.txt"],
        versions: { "old.txt": "1", "a.txt": "1", "b.txt": "1", "c.txt": "1" },
      },
      { ...answer, paths: ["old.txt"], versions: { "old.txt": "2" } },
    ]),
  );
});

it("counts each kind of a long save, and shows every file that was changed on both sides (core#2185)", async () => {
  await using chat = await folderChat("folder-long-save");
  const conflicts = [1, 2, 3, 4].map((n) => ({ path: `${n} (from Cloud).csv`, of: `${n}.csv` }));
  await act(() =>
    chat.server.set({
      ...chat.state,
      saves: [
        folderSave("long", {
          turns: [chat.turn(0)],
          filesTotal: 25,
          totals: { new: 20, changed: 1, beside: 4, deleted: 0 },
          conflicts,
        }),
        folderSave("agreed", {
          turns: [chat.turn(1)],
          files: [{ path: "old.txt", change: "deleted" }],
          filesTotal: 21,
          totals: { new: 0, changed: 0, beside: 0, deleted: 21 },
        }),
      ],
    }),
  );
  await expect.element(page.getByText("Saved 21 files to client-docs")).toBeVisible();
  await expect.element(page.getByText("Deleted 21 files from client-docs")).toBeVisible();
  // There is no such file any more to open.
  expect(page.getByRole("button", { name: "Open old.txt on this computer" }).elements()).toEqual(
    [],
  );
  const last = page.getByText(/^4\.csv was changed here and in Cloud/);
  expect(last.elements()).toEqual([]);
  await page.getByRole("button", { name: "and 21 more" }).click();
  await expect.element(last).toBeVisible();
});

it("takes the folder's changes to its copy before a message goes, and keeps the message when they can't (core#2185)", async () => {
  const elsewhere = DraftId.make("draft-elsewhere");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), elsewhere, {
      threadId: ThreadId.make("thread-elsewhere"),
    });
  await using chat = await folderChat("folder-send");
  const gate = Promise.withResolvers<void>();
  chat.server.control.upToDate = gate.promise;
  await chat.send("Change the price");
  await expect.element(page.getByText("Taking your latest files to Cloud…")).toBeVisible();
  expect(chat.sent()).toEqual([]);
  gate.resolve();
  await vi.waitFor(() => expect(chat.sent()).toEqual(["Change the price"]));

  chat.server.control.ready = false;
  await act(() =>
    chat.server.set({ ...chat.state, status: folderWaiting("file_denied", ["quote.txt"]) }),
  );
  await chat.send("Once more");
  await expect
    .element(page.getByText("Not sent yet: Cloud may have older files than client-docs"))
    .toBeVisible();
  await expect.element(chat.composer).toHaveTextContent("Once more");
  expect(chat.sent()).toEqual(["Change the price"]);
  await page.getByRole("button", { name: "Send anyway" }).click();
  await vi.waitFor(() => expect(chat.sent()).toEqual(["Change the price", "Once more"]));

  // Also when the person went on to another chat meanwhile.
  chat.server.control.ready = true;
  const away = Promise.withResolvers<void>();
  chat.server.control.upToDate = away.promise;
  await chat.send("And the date");
  await vi.waitFor(() => expect(chat.server.calls).toHaveLength(3));
  await act(() => chat.router.navigate({ to: "/draft/$draftId", params: { draftId: elsewhere } }));
  await expect.element(chat.composer).not.toBeInTheDocument();
  away.resolve();
  await vi.waitFor(() => expect(chat.sent().at(-1)).toBe("And the date"));
  await act(() => chat.router.history.back());
  await expect.element(chat.composer).toBeVisible();

  // A computer without the folder: the chat is as any other, with no line and no question.
  await act(() => publishFolderSyncs([]));
  await expect.element(page.getByText(/^LibraOS Next isn’t allowed/)).not.toBeInTheDocument();
  await chat.send("From elsewhere");
  await vi.waitFor(() => expect(chat.sent()).toHaveLength(4));
  expect(chat.server.calls).toHaveLength(3);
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

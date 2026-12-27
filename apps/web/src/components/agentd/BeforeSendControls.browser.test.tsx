import type { AgentdBeforeSendReview, AgentdPlugins } from "@t3tools/contracts/agentdPlugins";
import { EnvironmentId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { TooltipProvider } from "../ui/tooltip";
import { BeforeSendControls } from "./BeforeSendControls";
import { requestBeforeSendReview, useBeforeSendReviewStore } from "./beforeSendReviewStore";

const ENVIRONMENT = EnvironmentId.make("environment-1");
const THREAD = ThreadId.make("thread-1");
const MESSAGE = MessageId.make("message-1");
const REVIEW: AgentdBeforeSendReview = {
  reviewId: "review-1",
  threadId: THREAD,
  messageId: MESSAGE,
  plugins: ["Redactor"],
  original: { text: "my password is hunter2", attachments: [] },
  proposed: {
    text: "my password is [redacted]",
    attachments: [{ id: "file-1", name: "lease.docx.txt", text: "Tenant [PERSON_1]" }],
  },
  replacedFiles: [{ id: "file-1", name: "lease.docx" }],
  placeholders: [
    { placeholder: "[PERSON_2]", value: "Jonas Brekke", new: true },
    { placeholder: "[PERSON_1]", value: "Maren Holloway", new: false },
  ],
};

const state = vi.hoisted(() => ({
  plugins: null as AgentdPlugins | null,
  review: vi.fn(),
  confirm: vi.fn(),
  discard: vi.fn(),
}));

vi.mock(import("~/lib/agentdState"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useAgentdPlugins: (() => ({
      data: state.plugins,
    })) as unknown as typeof actual.useAgentdPlugins,
    useAgentdPluginCommands: (() => ({
      review: state.review,
      confirm: state.confirm,
      discard: state.discard,
    })) as unknown as typeof actual.useAgentdPluginCommands,
  };
});

function setup(beforeSend: boolean) {
  useBeforeSendReviewStore.setState({ request: null });
  state.plugins = {
    source: "cache",
    sources: [{ repository: "libraos/plugins", official: true, hasToken: false, state: "cache" }],
    developerMode: false,
    beforeSend,
    plugins: [
      {
        id: "redactor",
        origin: { kind: "official" },
        name: "Redactor",
        description: "",
        author: "",
        licence: "",
        version: "1.0.0",
        installedVersion: "1.0.0",
        hooks: ["before-send"],
        enabled: beforeSend,
        state: beforeSend ? "on" : "off",
      },
    ],
  };
  state.review.mockReset().mockResolvedValue({ _tag: "Success", value: REVIEW });
  state.confirm.mockReset().mockResolvedValue({ _tag: "Success", value: {} });
  state.discard.mockReset().mockResolvedValue({ _tag: "Success", value: {} });
  const onSent = vi.fn();
  return { onSent };
}

const controls = (
  <TooltipProvider>
    <BeforeSendControls environmentId={ENVIRONMENT} projectId={ProjectId.make("project-1")} />
  </TooltipProvider>
);

it("shows the indicator only while a before-send hook is ready, and asks for no review without one", async () => {
  const { onSent } = setup(false);
  await using screen = await render(controls, { router: false }); // no route is read
  await expect
    .element(screen.getByRole("img", { name: "Checked before sending" }))
    .not.toBeInTheDocument();
  requestBeforeSendReview({
    environmentId: ENVIRONMENT,
    threadId: THREAD,
    messageId: MESSAGE,
    onSent,
  });
  await vi.waitFor(() => expect(useBeforeSendReviewStore.getState().request).toBeNull());
  expect(state.review).not.toHaveBeenCalled();

  setup(true);
  await screen.rerender(
    <TooltipProvider>
      <BeforeSendControls environmentId={ENVIRONMENT} projectId={ProjectId.make("project-1")} />
    </TooltipProvider>,
  );
  await expect.element(screen.getByRole("img", { name: "Checked before sending" })).toBeVisible();
  await userEvent.hover(screen.getByRole("img", { name: "Checked before sending" }));
  await expect
    .element(page.getByText("Redactor (Official) checks each message before it is sent."))
    .toBeVisible();
});

it("the indicator names each plugin's source: Official, OWNER (private) or Local", async () => {
  setup(true);
  const official = state.plugins!.plugins[0]!;
  state.plugins = {
    ...state.plugins!,
    developerMode: true,
    plugins: [
      official,
      {
        ...official,
        id: "gh~acme~private~redactor",
        origin: { kind: "github", repository: "acme/private" },
        name: "Acme redactor",
      },
      {
        ...official,
        id: "local~draft",
        origin: { kind: "local", path: "/dev/draft" },
        name: "Draft",
      },
    ],
  };
  await using screen = await render(controls, { router: false }); // no route is read
  await userEvent.hover(screen.getByRole("img", { name: "Checked before sending" }));
  await expect
    .element(
      page.getByText(
        "Redactor (Official), Acme redactor (acme (private)), Draft (Local) checks each message before it is sent.",
      ),
    )
    .toBeVisible();
});

it("closing the review sends nothing and discards the held message", async () => {
  const { onSent } = setup(true);
  await using _screen = await render(controls, { router: false }); // no route is read
  requestBeforeSendReview({
    environmentId: ENVIRONMENT,
    threadId: THREAD,
    messageId: MESSAGE,
    onSent,
  });
  const dialog = page.getByRole("dialog", { name: "Review the changed message" });
  await expect.element(dialog).toBeVisible();
  const items = dialog.getByRole("listitem");
  await expect.element(items.nth(0)).toHaveTextContent("[PERSON_2]Jonas BrekkeNew");
  await expect
    .element(items.nth(1))
    .toHaveTextContent("[PERSON_1]Maren HollowayAlready in this conversation");
  await dialog.getByRole("button", { name: "Close" }).first().click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(state.discard).toHaveBeenCalledWith({
    environmentId: ENVIRONMENT,
    input: { reviewId: "review-1" },
  });
  expect(state.confirm).not.toHaveBeenCalled();
  expect(onSent).not.toHaveBeenCalled();
});

it("sends the content as the person edited it, then clears the draft", async () => {
  const { onSent } = setup(true);
  await using _screen = await render(controls, { router: false }); // no route is read
  requestBeforeSendReview({
    environmentId: ENVIRONMENT,
    threadId: THREAD,
    messageId: MESSAGE,
    onSent,
  });
  const dialog = page.getByRole("dialog", { name: "Review the changed message" });
  const message = dialog.getByRole("textbox", { name: "Message" });
  await expect.element(message).toHaveValue("my password is [redacted]");
  await userEvent.clear(message);
  await userEvent.type(message, "my password is secret");
  // A Word file the hook replaced is shown as the redacted text sent in its place.
  const file = dialog.getByRole("textbox", { name: /lease\.docx\.txt/ });
  await expect.element(file).toHaveValue("Tenant [PERSON_1]");
  await expect.element(dialog.getByText(/The text read from lease\.docx/)).toBeVisible();
  await dialog.getByRole("button", { name: "Send" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(state.confirm).toHaveBeenCalledWith({
    environmentId: ENVIRONMENT,
    input: {
      reviewId: "review-1",
      content: { text: "my password is secret", attachments: REVIEW.proposed.attachments },
    },
  });
  expect(onSent).toHaveBeenCalledOnce();
  expect(state.discard).not.toHaveBeenCalled();
});

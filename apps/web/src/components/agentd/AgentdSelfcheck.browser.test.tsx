import type { AgentdSelfcheck } from "@t3tools/contracts/agentd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";

const ENVIRONMENT = EnvironmentId.make("environment-1");
const REPORT = '{\n  "selfcheck": 1,\n  "problems": []\n}';

const state = vi.hoisted(() => ({
  enabled: true,
  view: null as AgentdSelfcheck | null,
  sends: [] as Array<unknown>,
}));

vi.mock(import("~/hooks/useSettings"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useEnvironmentSettings: ((
      _id: unknown,
      selector: (s: { agentdSelfcheck: boolean }) => unknown,
    ) =>
      selector({
        agentdSelfcheck: state.enabled,
      })) as unknown as typeof actual.useEnvironmentSettings,
    useUpdateEnvironmentSettings: (() =>
      () => {}) as unknown as typeof actual.useUpdateEnvironmentSettings,
  };
});

vi.mock(import("~/state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: (() => true) as never,
}));

vi.mock(import("~/state/query"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentQuery: (() => ({
    data: state.view,
    error: null,
    isPending: false,
    refresh: () => {},
  })) as never,
}));

vi.mock(import("~/state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: (() => async (args: unknown) => {
    state.sends.push(args);
    return { _tag: "Success", value: { reportsLeftToday: 2 } };
  }) as never,
}));

vi.mock(import("~/lib/agentdState"), async (importOriginal) => {
  const actual = await importOriginal();
  const allowed = Atom.make(true);
  return {
    ...actual,
    agentdEnvironment: {
      ...actual.agentdEnvironment,
      selfcheck: (() => null) as never,
      selfcheckSend: { permissionAtom: () => allowed } as never,
    },
  };
});

import { AgentdSelfcheckSection } from "./AgentdSelfcheck";

const view = (over: Partial<AgentdSelfcheck>): AgentdSelfcheck => ({
  state: "on",
  since: "2026-12-05T00:00:00Z",
  until: "2026-12-12T00:00:00Z",
  problems: [
    {
      fingerprint: "sc-0123456789ab",
      kind: "log",
      title: "logs: spawn <cmd> ENOENT",
      count: 4,
      first: "2026-12-10T00:00:00Z",
      latest: "2026-12-11T00:00:00Z",
      versions: ["0.6.0"],
      samples: ["spawn <cmd> ENOENT"],
    },
  ],
  report: REPORT,
  reportsLeftToday: 3,
  ...over,
});

it("lists the problems, shows the report, and sends exactly the text shown", async () => {
  state.enabled = true;
  state.view = view({});
  state.sends = [];
  await using screen = await render(<AgentdSelfcheckSection environmentId={ENVIRONMENT} />);

  await expect.element(screen.getByText("logs: spawn <cmd> ENOENT")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Review report" }));
  await expect.element(screen.getByText(/"selfcheck": 1/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  await vi.waitFor(() =>
    expect(state.sends).toEqual([{ environmentId: ENVIRONMENT, input: { report: REPORT } }]),
  );
});

it("offers no Send once the day's reports are used", async () => {
  state.view = view({ reportsLeftToday: 0 });
  await using screen = await render(<AgentdSelfcheckSection environmentId={ENVIRONMENT} />);
  await userEvent.click(screen.getByRole("button", { name: "Review report" }));
  await expect.element(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  await expect
    .element(screen.getByText("This computer has sent its reports for today."))
    .toBeVisible();
});

it("shows nothing, not even the switch, with DO_NOT_TRACK", async () => {
  state.enabled = false;
  state.view = view({ state: "doNotTrack", problems: [], report: null });
  await using screen = await render(<AgentdSelfcheckSection environmentId={ENVIRONMENT} />);
  expect(screen.container.textContent).toBe("");
});

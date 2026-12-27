import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Query = { data: unknown; error: string | null; isPending: boolean; refresh: () => void };

const { Children, h } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
  h: {
    query: null as Query | null,
    queried: [] as Array<string | null>,
    enabled: false,
    readDenied: false,
    allowed: new Set<string>(),
    commands: [] as Array<{ name: string; value: unknown }>,
    sendResult: { _tag: "Success", value: { reportsLeftToday: 2 } } as unknown,
  },
}));

vi.mock("react-native", () => ({ View: Children }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: (key: string) => h.allowed.has(key) }));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  isAtomCommandInterrupted: () => false,
  squashAtomCommandFailure: (result: { error: unknown }) => result.error,
}));
vi.mock("../../state/agentd", () => ({
  agentdEnvironment: {
    selfcheck: () => "selfcheck",
    selfcheckSend: { name: "send", permissionAtom: () => "canSend" },
  },
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: { updateSettings: { name: "settings", permissionAtom: () => "canToggle" } },
}));
vi.mock("../../state/entities", () => ({
  useEnvironmentServerConfig: () => ({ settings: { agentdSelfcheck: h.enabled } }),
}));
vi.mock("../../state/session", () => ({ useEnvironmentScopeDenied: () => h.readDenied }));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (key: string | null) => {
    h.queried.push(key);
    return key === null || h.query === null
      ? { data: null, error: null, isPending: false, refresh: vi.fn() }
      : h.query;
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: { name: string }) => async (value: unknown) => {
    h.commands.push({ name: command.name, value });
    return command.name === "send" ? h.sendResult : { _tag: "Success", value: {} };
  },
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <progress />,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/ListSection", () => ({
  ListSection: ({
    title,
    footer,
    children,
  }: {
    title: string;
    footer?: string;
    children?: ReactNode;
  }) => (
    <section>
      <h2>{title}</h2>
      {children}
      <footer>{footer}</footer>
    </section>
  ),
}));
vi.mock("../../components/ui/ListRowLayout", () => ({
  ListRowLayout: ({ label, description }: { label: string; description?: string }) => (
    <span>
      {label}
      <small>{description}</small>
    </span>
  ),
}));
vi.mock("../../components/ui/ListActionRow", () => ({
  ListActionRow: (props: {
    label: string;
    description?: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button disabled={props.disabled} onClick={props.onPress}>
      {props.label}
      {props.description ? <small>{props.description}</small> : null}
    </button>
  ),
}));
vi.mock("../../components/ui/ListToggleRow", () => ({
  ListToggleRow: (props: {
    label: string;
    value: boolean;
    disabled?: boolean;
    onValueChange: (v: boolean) => void;
  }) => (
    <input
      type="checkbox"
      aria-label={props.label}
      checked={props.value}
      disabled={props.disabled}
      onChange={() => props.onValueChange(!props.value)}
    />
  ),
}));

import { EngineSelfcheck } from "./EngineSelfcheck";

const environmentId = EnvironmentId.make("environment-1");
const REPORT = '{\n  "selfcheck": 1\n}';
const PROBLEM = {
  fingerprint: "sc-0123456789ab",
  kind: "log",
  title: "logs: spawn <cmd> ENOENT",
  count: 4,
  first: "2026-12-10T00:00:00Z",
  latest: "2026-12-11T00:00:00Z",
  versions: ["0.8.0"],
  samples: ["spawn <cmd> ENOENT"],
};
const on = (left = 3) => ({
  data: {
    state: "on",
    since: "2026-12-05T00:00:00Z",
    until: "2026-12-12T00:00:00Z",
    problems: [PROBLEM],
    report: REPORT,
    reportsLeftToday: left,
  },
  error: null,
  isPending: false,
  refresh: vi.fn(),
});

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

const mount = () => act(() => root.render(<EngineSelfcheck environmentId={environmentId} />));
const button = (label: string) =>
  [...container.querySelectorAll("button")].find((b) => b.textContent?.startsWith(label));
const press = async (label: string) => {
  await act(async () => {
    button(label)!.click();
  });
};

describe("EngineSelfcheck", () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    h.query = null;
    h.queried = [];
    h.enabled = false;
    h.readDenied = false;
    h.allowed = new Set(["canToggle", "canSend"]);
    h.commands = [];
    h.sendResult = { _tag: "Success", value: { reportsLeftToday: 2 } };
    container = document.createElement("div");
    root = createRoot(container);
  });
  afterEach(() => act(() => root.unmount()));

  it("is off by default, and turning it on patches the computer's setting", async () => {
    h.query = {
      data: { state: "off", reportsLeftToday: 3 },
      error: null,
      isPending: false,
      refresh: vi.fn(),
    };
    mount();
    const toggle = container.querySelector<HTMLInputElement>("input")!;
    expect(toggle.checked).toBe(false);
    expect(container.textContent).not.toContain("Review report");
    await act(async () => toggle.click());
    expect(h.commands).toEqual([
      { name: "settings", value: { environmentId, input: { patch: { agentdSelfcheck: true } } } },
    ]);
  });

  it("shows nothing, not even the switch, when DO_NOT_TRACK is set on the computer", () => {
    h.enabled = true;
    h.query = {
      data: { state: "doNotTrack", reportsLeftToday: 3 },
      error: null,
      isPending: false,
      refresh: vi.fn(),
    };
    mount();
    expect(container.textContent).toBe("");
  });

  it("does not run the self-check for a connection without diagnostics read", () => {
    h.readDenied = true;
    mount();
    expect(h.queried.every((key) => key === null)).toBe(true);
    expect(container.textContent).toBe("");
  });

  it("lists the problems and sends exactly the report it showed, only on Send", async () => {
    h.enabled = true;
    const query = on();
    h.query = query;
    mount();
    expect(container.textContent).toContain("logs: spawn <cmd> ENOENT");
    expect(container.textContent).toContain("sc-0123456789ab");
    expect(button("Send")).toBeUndefined();
    await press("Review report");
    expect(container.textContent).toContain(REPORT);
    expect(h.commands).toEqual([]);
    await press("Send");
    expect(h.commands).toEqual([
      { name: "send", value: { environmentId, input: { report: REPORT } } },
    ]);
    expect(container.textContent).toContain("Report sent. Thank you.");
    expect(query.refresh).toHaveBeenCalled();
  });

  it("shows the server's refusal and offers no Send once today's reports are used", async () => {
    h.enabled = true;
    h.query = on();
    h.sendResult = {
      _tag: "Failure",
      error: new Error("This machine has sent its self-check reports for today."),
    };
    mount();
    await press("Review report");
    await press("Send");
    expect(container.textContent).toContain("sent its self-check reports for today");

    h.query = on(0);
    mount();
    expect(button("Send")!.disabled).toBe(true);
    expect(container.textContent).toContain("This computer has sent its reports for today.");
  });

  it("offers no Send to a connection that may not send, and no switch change without settings write", async () => {
    h.enabled = true;
    h.query = on();
    h.allowed = new Set();
    mount();
    expect(container.querySelector<HTMLInputElement>("input")!.disabled).toBe(true);
    await press("Review report");
    expect(button("Send")).toBeUndefined();
    expect(container.textContent).toContain(
      "This connection cannot send reports from this computer.",
    );
  });
});

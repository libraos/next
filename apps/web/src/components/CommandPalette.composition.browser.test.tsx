import "~/index.css";

import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type { FilesystemBrowseEntry } from "@t3tools/contracts/filesystem";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { act, render, stubGlobal } from "../../test/render";
import { workspaceMachineAtom } from "./agentd/cloudAccounts";
import { CommandPalette } from "./CommandPaletteHost";
import { toastManager } from "./ui/toast";
import { openCommandPalette } from "../commandPaletteBus";
import { DraftId } from "../composerDraftStore";
import { primaryServerKeybindingsAtom } from "../state/server";
import { filesystemEnvironment } from "../state/filesystem";
import { projectEnvironment } from "../state/projects";
import { sourceControlEnvironment } from "../state/sourceControl";
import { vcsEnvironment } from "../state/vcs";

const createdProject = {
  _tag: "Success",
  value: { projectId: "project-created", workspaceRoot: "/workspace/new-project" },
} as const;

const scopes = vi.hoisted(() => ({
  denied: undefined as string | undefined,
  sourceControl: undefined as unknown,
  isBrowsePending: false,
  isRemote: false,
  lookupRepository: vi.fn(),
  hasRemote: false,
  remoteIsWorkspace: false,
  projects: [] as EnvironmentProject[],
  remoteProviders: [] as ServerProvider[],
  browse: vi.fn().mockResolvedValue({ _tag: "Success", value: { entries: [] } }),
  moveWorkspace: vi.fn().mockResolvedValue({ _tag: "Success" }),
  createNewProject: vi.fn<() => Promise<typeof createdProject>>(),
  openDraft: vi.fn<(projectRef?: ReturnType<typeof scopeProjectRef>) => Promise<void>>(),
  addProject:
    vi.fn<
      (command?: {
        readonly environmentId: EnvironmentId;
        readonly input: { readonly projectId: ProjectId; readonly workspaceRoot: string };
      }) => Promise<{ _tag: "Success"; value: Partial<EnvironmentProject> }>
    >(),
  drives: null as ReadonlyArray<FilesystemBrowseEntry> | null,
  createFolder: vi.fn<() => Promise<{ _tag: "Success"; value: { fullPath: string } }>>(),
  waitForProject: vi.fn<() => Promise<EnvironmentProject | undefined>>(),
  readFolderStatus: vi.fn<() => Promise<{ _tag: "Success"; value: { isRepo: boolean } }>>(),
}));
const setup = (deniedScope?: string, sourceControl?: unknown, isBrowsePending = false) => {
  scopes.denied = deniedScope;
  scopes.isRemote = false;
  scopes.sourceControl = sourceControl;
  scopes.hasRemote = false;
  scopes.remoteIsWorkspace = false;
  scopes.drives = null;
  scopes.createFolder.mockReset();
  scopes.projects = [];
  scopes.remoteProviders = [];
  scopes.browse.mockClear();
  scopes.moveWorkspace.mockClear();
  scopes.createNewProject.mockReset().mockResolvedValue(createdProject);
  scopes.openDraft.mockReset().mockResolvedValue(undefined);
  scopes.addProject.mockReset().mockResolvedValue({
    _tag: "Success",
    value: { id: ProjectId.make("project-cloned") },
  });
  scopes.isBrowsePending = isBrowsePending;
  scopes.waitForProject.mockReset().mockResolvedValue(undefined);
  scopes.readFolderStatus
    .mockReset()
    .mockResolvedValue({ _tag: "Success", value: { isRepo: true } });
};

vi.mock("./agentd/projectTrust", () => ({ askAddedProjectTrust: async () => {} }));
vi.mock("@effect/atom-react", async (original) => ({
  ...(await original<typeof import("@effect/atom-react")>()),
  useAtomValue: (atom: unknown) =>
    atom === primaryServerKeybindingsAtom
      ? DEFAULT_RESOLVED_KEYBINDINGS
      : atom === workspaceMachineAtom(EnvironmentId.make("remote"))
        ? scopes.remoteIsWorkspace
        : [],
}));
vi.mock("./ProjectFavicon", async (original) => ({
  ...(await original<typeof import("./ProjectFavicon")>()),
  ProjectFavicon: () => null,
}));
vi.mock("../hooks/useTheme", () => ({
  useRenderedAppearance: () => "light",
  useTheme: () => ({ theme: "t3-chat", resolvedTheme: "light", appearanceMode: "light" }),
}));
vi.mock("../hooks/useCustomThemes", () => ({ useCustomThemes: () => [] }));
vi.mock("../hooks/useEnvironmentTheme", () => ({ useEnvironmentThemeDefinitions: () => [] }));
vi.mock("../hooks/useSettings", async (original) => ({
  ...(await original<typeof import("../hooks/useSettings")>()),
  useClientSettings: () => DEFAULT_CLIENT_SETTINGS,
  useUpdateEnvironmentSettings: () => () => undefined,
}));
vi.mock("../hooks/useScratchProject", () => ({
  useScratchProject: () => ({
    scratchEnvironmentId: () => null,
    scratchWorkspaceRootFor: () => null,
  }),
}));
vi.mock("./agentd/StartTaskDialog", () => ({
  openStartTaskDialog: () => undefined,
  StartTaskDialogHost: () => null,
  useCanStartTask: () => false,
}));
vi.mock("../hooks/useHandleNewThread", () => ({
  useHandleNewThread: () => ({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: null,
    handleNewThread: scopes.openDraft,
  }),
  useNewThreadHandler: () => async () => undefined,
}));
vi.mock("../hooks/useOpenPanelPullRequestUrl", () => ({ useOpenPanelPullRequestUrl: () => null }));
vi.mock("../connection/useDesktopLocalBootstraps", () => ({ useDesktopLocalBootstraps: () => [] }));
vi.mock("./agentd/useSwitchTeamPaletteItem", () => ({ useSwitchTeamPaletteItem: () => null }));
vi.mock("../lib/libraosGatewayState", async (original) => ({
  ...(await original<typeof import("../lib/libraosGatewayState")>()),
  useLibraosCredits: () => ({ data: null }),
}));
vi.mock("../state/use-atom-command", () => ({
  // The add-project destination step starts a clone and follows its project id.
  useAtomCommand: (command: unknown) =>
    command === projectEnvironment.createNew
      ? scopes.createNewProject
      : command === projectEnvironment.create
        ? scopes.addProject
        : command === projectEnvironment.moveThreadWorkspace
          ? scopes.moveWorkspace
          : command === vcsEnvironment.refreshLocalStatusForPicker
            ? scopes.readFolderStatus
            : command === filesystemEnvironment.createFolder
              ? scopes.createFolder
              : async () => ({ _tag: "Success", value: { projectId: "project-cloned" } }),
}));
vi.mock("../state/use-atom-query-runner", () => ({
  // Doubles as the add-project folder scan, which finds nothing to track.
  useAtomQueryRunner: (family: unknown) =>
    family === sourceControlEnvironment.repository ? scopes.lookupRepository : scopes.browse,
}));
vi.mock("../state/environments", async (original) => ({
  ...(await original<typeof import("../state/environments")>()),
  useEnvironments: () => ({
    environments: [
      {
        environmentId: scopes.isRemote ? "remote" : "local",
        label: scopes.isRemote ? "Remote server" : "Local",
        connection: { phase: "connected" },
        entry: {
          target: {
            _tag: scopes.isRemote ? "BearerConnectionTarget" : "PrimaryConnectionTarget",
            connectionId: "remote:398",
          },
        },
        serverConfig: {
          environment: {
            platform: { os: "linux" },
            capabilities: {
              projectCloneTracking: true,
              issues: true,
              pullRequests: true,
              triage: true,
            },
          },
          settings: { addProjectBaseDirectory: "/workspace/" },
          newProjectsRoot: "/managed/projects/",
          ...(scopes.drives ? { folderPicker: true } : {}),
          providers: [],
        },
      },
      ...(scopes.hasRemote
        ? [
            {
              environmentId: "remote",
              label: "Build machine",
              connection: { phase: "connected" },
              entry: { target: { _tag: "BearerConnectionTarget", connectionId: "saved:remote" } },
              serverConfig: {
                environment: { platform: { os: "linux" }, capabilities: {} },
                settings: { addProjectBaseDirectory: "/remote/" },
                providers: scopes.remoteProviders,
              },
            },
          ]
        : []),
    ],
  }),
  usePrimaryEnvironmentId: () => "local",
  useEnvironmentProviders: () =>
    new Map([
      ["local", []],
      ["remote", scopes.remoteProviders],
    ]),
}));
vi.mock("../state/entities", async (original) => ({
  ...(await original<typeof import("../state/entities")>()),
  useProjects: () => scopes.projects,
  usePaletteThreadShells: () => [],
  readVisibleThreadShells: () => [],
  useHiddenThreadKeys: () => new Set(),
  useAnyEnvironmentHiding: () => false,
  useEnvironmentThreadRefs: () => [],
  useServerConfigs: () => new Map(),
  useProjectOrganizationEnvironmentIds: () => new Set(),
  waitForProject: scopes.waitForProject,
}));
vi.mock("../state/queries", async (original) => ({
  ...(await original<typeof import("../state/queries")>()),
  useThreadSearch: (_environmentIds: unknown, query: string) => ({
    matches: [],
    query,
    isPending: false,
    isSettled: true,
    failed: false,
  }),
}));
vi.mock("../state/session", async (original) => ({
  ...(await original<typeof import("../state/session")>()),
  useEnvironmentScope: (_environmentId: unknown, scope: string) => scope !== scopes.denied,
  readEnvironmentScope: () => true,
}));
vi.mock("../state/filesystem", async (original) => ({
  ...(await original<typeof import("../state/filesystem")>()),
  useFilesystemReadAccess: () => ({ canReadFiles: true, isPending: false, error: null }),
}));
vi.mock("../state/query", async (original) => ({
  ...(await original<typeof import("../state/query")>()),
  useEnvironmentQuery: (atom: unknown) => {
    const remoteBrowse = (partialPath: string) =>
      filesystemEnvironment.browse({
        environmentId: EnvironmentId.make("remote"),
        input: { partialPath },
      });
    if (
      scopes.drives &&
      atom ===
        filesystemEnvironment.listDrives({ environmentId: EnvironmentId.make("remote"), input: {} })
    ) {
      return { data: { drives: scopes.drives }, isLoading: false, isPending: false };
    }
    const data =
      scopes.hasRemote && atom === remoteBrowse("/remote/")
        ? { parentPath: "/remote", entries: [{ name: "app", fullPath: "/remote/app" }] }
        : scopes.hasRemote && atom === remoteBrowse("/remote/app/")
          ? { parentPath: "/remote/app", entries: [] }
          : scopes.sourceControl;
    return { data, isLoading: false, isPending: scopes.isBrowsePending };
  },
}));
vi.mock("./settings/useAvailableSettingsSearchItems", () => ({
  useAvailableSettingsSearchItems: () => [],
}));

it.each([
  { entry: "palette", desktop: false, remote: true },
  { entry: "add-project", desktop: true, remote: false },
])(
  "chooses the server folder before creating from $entry (desktop: $desktop)",
  async ({ entry, desktop, remote }) => {
    setup(undefined, {
      versionControlSystems: [],
      sourceControlProviders: [],
      parentPath: "/srv/code",
      entries: [{ name: "code", fullPath: "/srv/code" }],
    });
    scopes.isRemote = remote;
    using _bridge = stubGlobal("desktopBridge", desktop ? {} : undefined);
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
    await act(() =>
      openCommandPalette(entry === "add-project" ? { open: "add-project" } : undefined),
    );
    await page.getByRole("option", { name: /^New project/ }).click();
    await expect
      .element(page.getByText("Goes in /managed/projects/", { exact: true }))
      .toBeVisible();
    await page.getByRole("combobox").fill("Pinball Stats");
    await page.getByRole("option", { name: /^Choose folder/ }).click();
    await expect.element(page.getByRole("combobox")).toHaveValue("/workspace/");
    await page.getByRole("combobox").fill("/srv/co");
    await page.getByRole("option", { name: "code", exact: true }).click();
    await expect.element(page.getByRole("combobox")).toHaveValue("/srv/code/");
    await page.getByRole("button", { name: "Use this folder", exact: true }).click();
    await expect.element(page.getByRole("combobox")).toHaveValue("Pinball Stats");
    await expect
      .element(page.getByText("Creates /srv/code/pinball-stats", { exact: true }))
      .toBeVisible();
    expect(scopes.createNewProject).not.toHaveBeenCalled();
    await page.getByRole("button", { name: /^Create \(/ }).click();
    expect(scopes.createNewProject).toHaveBeenCalledWith({
      environmentId: remote ? "remote" : "local",
      input: { name: "Pinball Stats", parentDirectory: "/srv/code" },
    });
  },
);

it("keeps the project name when cancelling a folder selection and can restore the default", async () => {
  setup();
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openCommandPalette({ open: "add-project" }));
  await page.getByRole("option", { name: /^New project/ }).click();
  await page.getByRole("combobox").fill("Keep my name");
  await page.getByRole("option", { name: /^Choose folder/ }).click();
  await page.getByRole("combobox").fill("/srv/cancelled/");
  await page.getByRole("combobox").fill("");
  await expect.element(page.getByRole("combobox")).toHaveValue("Keep my name");
  await expect
    .element(page.getByText("Creates /managed/projects/keep-my-name", { exact: true }))
    .toBeVisible();
  await page.getByRole("option", { name: /^Choose folder/ }).click();
  await page.getByRole("combobox").fill("/srv/chosen/");
  await userEvent.keyboard("{Enter}");
  await page.getByRole("option", { name: /^Use the default folder/ }).click();
  await expect
    .element(page.getByText("Creates /managed/projects/keep-my-name", { exact: true }))
    .toBeVisible();
  await page.getByRole("button", { name: /^Create \(/ }).click();
  expect(scopes.createNewProject).toHaveBeenCalledWith({
    environmentId: "local",
    input: { name: "Keep my name" },
  });
});

it("chooses a new project's folder in the system dialog on this computer", async () => {
  setup();
  const pickFolder = vi
    .fn<() => Promise<string | null>>()
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce("/Volumes/Backup/Clients");
  using _bridge = stubGlobal("desktopBridge", { pickFolder });
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openCommandPalette({ open: "add-project" }));
  await page.getByRole("option", { name: /^New project/ }).click();
  await page.getByRole("combobox").fill("Pinball Stats");
  await page.getByRole("option", { name: /^Choose folder/ }).click();
  await vi.waitFor(() => expect(pickFolder).toHaveBeenCalledTimes(1));
  await expect
    .element(page.getByText("Creates /managed/projects/pinball-stats", { exact: true }))
    .toBeVisible();
  await page.getByRole("option", { name: /^Choose folder/ }).click();
  await expect
    .element(page.getByText("Creates /Volumes/Backup/Clients/pinball-stats", { exact: true }))
    .toBeVisible();
  await expect.element(page.getByRole("combobox")).toHaveValue("Pinball Stats");
  await page.getByRole("button", { name: /^Create \(/ }).click();
  expect(scopes.createNewProject).toHaveBeenCalledWith({
    environmentId: "local",
    input: { name: "Pinball Stats", parentDirectory: "/Volumes/Backup/Clients" },
  });
});

it("browses folders in the app when the project goes on another machine", async () => {
  setup();
  scopes.isRemote = true;
  const pickFolder = vi.fn<() => Promise<string | null>>();
  using _bridge = stubGlobal("desktopBridge", { pickFolder });
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openCommandPalette({ open: "add-project" }));
  await page.getByRole("option", { name: /^New project/ }).click();
  await page.getByRole("option", { name: /^Choose folder/ }).click();
  await expect
    .element(page.getByRole("button", { name: "Use this folder", exact: true }))
    .toBeVisible();
  expect(pickFolder).not.toHaveBeenCalled();
});

it("opens another drive and makes a folder for a project on another machine", async () => {
  setup(undefined, {
    versionControlSystems: [],
    sourceControlProviders: [],
    parentPath: "/media/ana/Backup",
    entries: [{ name: "photos", fullPath: "/media/ana/Backup/photos" }],
  });
  scopes.isRemote = true;
  scopes.drives = [{ name: "Backup", fullPath: "/media/ana/Backup" }];
  scopes.createFolder.mockResolvedValue({
    _tag: "Success",
    value: { fullPath: "/media/ana/Backup/Clients" },
  });
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openCommandPalette({ open: "add-project" }));
  await page.getByRole("option", { name: /^New project/ }).click();
  await page.getByRole("option", { name: /^Choose folder/ }).click();
  await page.getByRole("option", { name: /^Backup/ }).click();
  await expect.element(page.getByRole("combobox")).toHaveValue("/media/ana/Backup/");
  await expect.element(page.getByRole("option", { name: /^Backup/ })).not.toBeInTheDocument();

  await page.getByRole("option", { name: "New folder", exact: true }).click();
  await expect.element(page.getByRole("combobox")).toHaveValue("/media/ana/Backup/New folder");
  await userEvent.keyboard("Clients");
  await expect.element(page.getByRole("combobox")).toHaveValue("/media/ana/Backup/Clients");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("combobox")).toHaveValue("/media/ana/Backup/Clients/");
  expect(scopes.createFolder).toHaveBeenCalledExactlyOnceWith({
    environmentId: "remote",
    input: { parentPath: "/media/ana/Backup", name: "Clients" },
  });
  expect(scopes.createNewProject).not.toHaveBeenCalled();
});

async function submitProjectAdd(source: string, input: string, draftId?: DraftId) {
  await act(() => openCommandPalette({ open: "add-project", ...(draftId && { draftId }) }));
  await page.getByText(source, { exact: true }).click();
  await page.getByRole("combobox").fill(input);
  await userEvent.keyboard("{Enter}");
}

it.each([
  { picked: false, isRepo: false, warned: true },
  { picked: true, isRepo: false, warned: true },
  { picked: false, isRepo: true, warned: false },
])(
  "warns after adding a local folder only when it is not in a Git repository (%j)",
  async (row) => {
    setup();
    scopes.readFolderStatus.mockResolvedValue({ _tag: "Success", value: { isRepo: row.isRepo } });
    using toast = vi.spyOn(toastManager, "add");
    using _bridge = stubGlobal(
      "desktopBridge",
      row.picked
        ? { getWslState: async () => null, pickFolder: async () => "/workspace/plain" }
        : undefined,
    );
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
    if (row.picked) {
      await act(() => openCommandPalette({ open: "add-project" }));
      await page.getByText("Local folder", { exact: true }).click();
    } else {
      await submitProjectAdd("Local folder", "/workspace/plain");
    }
    await vi.waitFor(() =>
      expect(scopes.readFolderStatus).toHaveBeenCalledExactlyOnceWith({
        environmentId: "local",
        input: { cwd: "/workspace/plain", omitResult: false },
      }),
    );
    // The palette's handler was attached first, so it has run once this settles.
    await act(() => scopes.readFolderStatus.mock.results[0]?.value);
    const warnings = toast.mock.calls.filter(
      ([options]) => options.title === "Not a Git repository",
    );
    expect(warnings.map(([options]) => options.description)).toEqual(
      row.warned
        ? [
            "/workspace/plain is not in a Git repository. The project works, but worktrees and checkpoints need Git.",
          ]
        : [],
    );
  },
);

const environmentId = EnvironmentId.make("local");

it("rejects a picked POSIX folder whose name ends in a space instead of adding its sibling", async () => {
  setup();
  scopes.projects = [
    {
      id: ProjectId.make("demo"),
      environmentId,
      title: "demo",
      workspaceRoot: "/workspace/demo",
      defaultModelSelection: null,
      scripts: [],
      createdAt: "2026-12-13T00:00:00.000Z",
      updatedAt: "2026-12-13T00:00:00.000Z",
    },
  ];
  using _bridge = stubGlobal("desktopBridge", {
    getWslState: async () => null,
    pickFolder: async () => "/workspace/demo ",
  });
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  using toast = vi.spyOn(toastManager, "add");
  await act(() => openCommandPalette({ open: "add-project" }));
  await page.getByText("Local folder", { exact: true }).click();

  await vi.waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "error",
        description:
          "This folder's name ends in whitespace, which project paths cannot keep. Rename the folder, then choose it again.",
      }),
    ),
  );
  expect(scopes.addProject).not.toHaveBeenCalled();
  expect(scopes.openDraft).not.toHaveBeenCalled();
});

it.each([
  {
    submits: ["next", "right"],
    replies: [
      ["next", 0],
      ["right", 1],
    ],
    opens: "right",
  },
] as const)("opens only the newest folder when replies arrive %j", async (row) => {
  setup();
  const pending = new Map<string, PromiseWithResolvers<void>>();
  scopes.addProject.mockImplementation(async (command) => {
    if (!command) throw new Error("Missing create command");
    const reply = Promise.withResolvers<void>();
    pending.set(command.input.workspaceRoot, reply);
    await reply.promise;
    return { _tag: "Success", value: { id: command.input.projectId } };
  });
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  const [first, ...rest] = row.submits;
  await submitProjectAdd("Local folder", `/workspace/${first}`);
  for (const name of rest) {
    await page.getByRole("combobox").fill(`/workspace/${name}`);
    await userEvent.keyboard("{Enter}");
  }
  for (const [name, opens] of row.replies) {
    await act(async () => {
      const reply = pending.get(`/workspace/${name}`);
      reply?.resolve();
      await reply?.promise;
    });
    expect(scopes.openDraft).toHaveBeenCalledTimes(opens);
  }
  const creates = scopes.addProject.mock.calls.map(([command]) => command);
  expect(creates.map((command) => [command?.environmentId, command?.input.workspaceRoot])).toEqual([
    [environmentId, "/workspace/next"],
    [environmentId, "/workspace/right"],
  ]);
  const opened = creates.find(
    (command) => command?.input.workspaceRoot === `/workspace/${row.opens}`,
  );
  expect(scopes.openDraft).toHaveBeenLastCalledWith(
    expect.objectContaining({ environmentId, projectId: opened?.input.projectId }),
  );
});

it("names a Cloud workspace as one in Add project's environments, never by its id", async () => {
  setup();
  scopes.hasRemote = true;
  scopes.remoteIsWorkspace = true;
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openCommandPalette({ open: "add-project" }));

  const workspace = page.getByRole("option", { name: /Build machine/ });
  await expect.element(workspace).toHaveTextContent("Build machineCloud workspace");
  await expect.element(workspace).not.toHaveTextContent("remote");
  await expect
    .element(page.getByRole("option", { name: /^This device/ }))
    .toHaveTextContent("This deviceThis device");
});

it("starts a grouped project's thread on the checkout whose machine has a usable provider", async () => {
  setup();
  scopes.hasRemote = true;
  scopes.remoteProviders = [
    {
      instanceId: ProviderInstanceId.make("codex"),
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: "1.0.0",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-12-13T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ];
  const checkout = {
    id: ProjectId.make("demo-local"),
    environmentId,
    title: "demo",
    workspaceRoot: "/workspace/demo",
    repositoryIdentity: {
      canonicalKey: "github.com/example/demo",
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: "https://github.com/example/demo.git",
      },
    },
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-12-13T00:00:00.000Z",
    updatedAt: "2026-12-13T00:00:00.000Z",
  } satisfies EnvironmentProject;
  const usable = {
    ...checkout,
    id: ProjectId.make("demo-remote"),
    environmentId: EnvironmentId.make("remote"),
    workspaceRoot: "/remote/demo",
  };
  scopes.projects = [checkout, usable];
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openCommandPalette({ open: "new-thread-in" }));
  await page.getByRole("option", { name: /demo/ }).click();

  await vi.waitFor(() => expect(scopes.openDraft).toHaveBeenCalledOnce());
  expect(scopes.openDraft).toHaveBeenCalledWith(scopeProjectRef(usable.environmentId, usable.id));
});

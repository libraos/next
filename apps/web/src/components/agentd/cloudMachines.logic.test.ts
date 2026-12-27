import {
  type ConnectionCatalogEntry,
  RelayConnectionTarget,
  SshConnectionTarget,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import type { WorkspacePlace } from "./cloudRun.logic";
import { cloudMachinesOf, withCloudLabels, withMark, withoutMark } from "./cloudMachines.logic";

const CLOUD = EnvironmentId.make("env-cloud");
const SPARE = EnvironmentId.make("env-spare");
const SSH = EnvironmentId.make("env-ssh");

const relay = (environmentId: EnvironmentId, label: string): ConnectionCatalogEntry => ({
  target: new RelayConnectionTarget({ environmentId, label }),
  profile: Option.none(),
  enabled: true,
});

describe("which saved machines are Cloud workspaces", () => {
  it("keeps one machine per workspace, and forgets one disconnected", () => {
    const marked = withMark({ "env-old": "cloud" }, CLOUD, "cloud");
    expect(marked).toEqual({ [CLOUD]: "cloud" });
    expect(withMark(marked, CLOUD, "cloud")).toBe(marked);
    expect(withoutMark(withMark(marked, SPARE, "spare"), "cloud")).toEqual({ [SPARE]: "spare" });
    expect(withoutMark(marked, "spare")).toBe(marked);
  });

  it("calls the one Run on last used Cloud, else the only one, else the one named cloud", () => {
    const saved = () => true;
    const both = { [CLOUD]: "cloud", [SPARE]: "spare" };
    expect([...cloudMachinesOf(both, new Set(), saved)]).toEqual([
      [CLOUD, { workspace: "cloud", cloud: true, guessed: true }],
      [SPARE, { workspace: "spare", cloud: false, guessed: true }],
    ]);
    expect(cloudMachinesOf(both, new Set(["spare"]), saved).get(SPARE)?.cloud).toBe(true);
    expect(cloudMachinesOf({ [SPARE]: "spare" }, new Set(), saved).get(SPARE)?.cloud).toBe(true);
    // A machine removed here is no Cloud, and leaves the other one the only one.
    const onlySpare = cloudMachinesOf(both, new Set(), (id) => id === SPARE);
    expect([...onlySpare]).toEqual([[SPARE, { workspace: "spare", cloud: true, guessed: true }]]);
  });

  it("calls Cloud only one where new workspaces open now, once Engine says where (core#2145)", () => {
    const listed = (name: string, own: boolean) => ({
      name,
      state: "running" as const,
      localKey: true,
      ...(own ? { ownGateway: { origin: null } } : {}),
    });
    const workspaces = [listed("cloud", false), listed("spare", true)];
    const both = { [CLOUD]: "cloud", [SPARE]: "spare" };
    const cloudOf = (place: WorkspacePlace, marks: Readonly<Record<string, string>> = both) =>
      [...cloudMachinesOf(marks, new Set(["cloud"]), () => true, { workspaces, place }).values()]
        .filter((machine) => machine.cloud)
        .map((machine) => machine.workspace);
    expect(cloudOf({ kind: "cloud" })).toEqual(["cloud"]);
    expect(cloudOf({ kind: "gateway", origin: "https://gateway.example.com" })).toEqual(["spare"]);
    // LibraOS Cloud's alone is connected here: Cloud isn't it, so no machine is.
    const alone = { [CLOUD]: "cloud" };
    expect(cloudOf({ kind: "gateway", origin: "https://gateway.example.com" }, alone)).toEqual([]);
  });

  it("never calls another account's Cloud, also while Engine hasn't said where new ones open (core#2181)", () => {
    const others = new Set(["cloud"]);
    const machines = cloudMachinesOf(
      { [CLOUD]: "cloud", [SPARE]: "cloud-2" },
      new Set(["cloud"]),
      () => true,
      null,
      others,
    );
    expect(machines.get(CLOUD)).toMatchObject({ workspace: "cloud", cloud: false });
    expect(machines.get(SPARE)?.cloud).toBe(true);
  });
});

describe("the catalog as the app names it", () => {
  const catalog = {
    isReady: true,
    entries: new Map([
      [CLOUD, relay(CLOUD, "tpl-35a3")],
      [SPARE, relay(SPARE, "tpl-9f10")],
      [
        SSH,
        {
          target: new SshConnectionTarget({
            environmentId: SSH,
            label: "devbox",
            connectionId: "c",
          }),
          profile: Option.none(),
          enabled: true,
        },
      ],
    ]),
  };
  const machines = new Map([
    [CLOUD, { workspace: "cloud", cloud: true }],
    [SPARE, { workspace: "spare", cloud: false }],
  ]);

  it("names Cloud's machine Cloud and another workspace by its name, never its hostname", () => {
    const named = withCloudLabels(catalog, machines, "Cloud");
    expect(named.entries.get(CLOUD)?.target.label).toBe("Cloud");
    expect(named.entries.get(SPARE)?.target.label).toBe("spare");
    // The route stays what it was, so code that tells routes apart still can.
    expect(named.entries.get(CLOUD)?.target).toBeInstanceOf(RelayConnectionTarget);
    expect(named.entries.get(CLOUD)?.target.environmentId).toBe(CLOUD);
    // An SSH machine is unchanged, the same entry.
    expect(named.entries.get(SSH)).toBe(catalog.entries.get(SSH));
    // The catalog itself keeps the reported name, for the details page.
    expect(catalog.entries.get(CLOUD)?.target.label).toBe("tpl-35a3");
  });

  it("hands back the same entries while nothing changed, and the catalog with no workspace", () => {
    const first = withCloudLabels(catalog, machines, "Cloud");
    const second = withCloudLabels(catalog, machines, "Cloud");
    expect(second.entries.get(CLOUD)).toBe(first.entries.get(CLOUD));
    expect(withCloudLabels(catalog, new Map(), "Cloud")).toBe(catalog);
    // A server that already calls itself Cloud (core#2072) is left as it is.
    const named = { ...catalog, entries: new Map([[CLOUD, relay(CLOUD, "Cloud")]]) };
    expect(withCloudLabels(named, machines, "Cloud")).toBe(named);
  });
});

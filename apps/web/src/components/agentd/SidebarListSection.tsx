import type { ThreadListSectionId } from "@t3tools/client-runtime/state/thread-list-grouping";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import { T, useMessages } from "gt-react";

import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { useCountFormat } from "./CodeSidebar";
import { DATE_SECTION_LABELS, STATUS_SECTION_LABELS } from "./sidebarGrouping";

export interface SidebarSectionMachine {
  readonly label: string;
  readonly kind: EnvironmentMachineKind;
  readonly isLocal: boolean;
  readonly connected: boolean;
}

/** The heading of one machine, status or date in the grouped sidebar list. */
export function SidebarListSection(props: {
  readonly id: ThreadListSectionId;
  readonly rowId: string;
  /** Set for a machine's section. */
  readonly machine: SidebarSectionMachine | null;
  readonly count: number;
  readonly collapsed: boolean;
  readonly onToggle: (rowId: string) => void;
}) {
  const m = useMessages();
  const formatCount = useCountFormat();
  const { id, machine } = props;
  return (
    <li data-testid="sidebar-list-section" className="mx-0.5 mt-2 list-none first:mt-0">
      <CollapsibleSectionHeader
        data-sidebar-row={props.rowId}
        expanded={!props.collapsed}
        tone="emphasized"
        onClick={() => props.onToggle(props.rowId)}
        accessory={
          <>
            {machine === null ? null : machine.connected ? (
              <span className="size-1.5 shrink-0 rounded-full bg-success">
                <span className="sr-only">
                  <T context="machine connection state">Connected</T>
                </span>
              </span>
            ) : (
              <span className="shrink-0 font-normal text-sidebar-muted-foreground">
                <T context="machine connection state">Not connected</T>
              </span>
            )}{" "}
            {machine === null || props.collapsed ? (
              <span className="shrink-0 font-normal tabular-nums">{formatCount(props.count)}</span>
            ) : null}
          </>
        }
      >
        {machine !== null ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <EnvironmentMachineIcon aria-hidden kind={machine.kind} className="size-3.5 shrink-0" />
            <bdi className="min-w-0 truncate">{machine.label}</bdi>{" "}
            {machine.isLocal ? (
              <span className="shrink-0 font-normal text-sidebar-muted-foreground">
                <T context="beside the name of the machine the person is on">this computer</T>
              </span>
            ) : null}
          </span>
        ) : id.kind === "status" ? (
          m(STATUS_SECTION_LABELS[id.section])
        ) : id.kind === "date" ? (
          m(DATE_SECTION_LABELS[id.section])
        ) : null}
      </CollapsibleSectionHeader>
    </li>
  );
}

import {
  SIDEBAR_GROUPING_LABELS,
  sidebarGroupings,
  type SidebarGrouping,
} from "@t3tools/client-runtime/state/thread-list-grouping";
import { T, useGT, useMessages } from "gt-react";
import { ChevronRightIcon, LayersIcon } from "lucide-react";

import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuTrigger,
} from "../ui/menu";
import { chooseSidebarGrouping } from "./sidebarGrouping";

/** The first row of the sidebar's filter menu: how the Code list is grouped. */
export function SidebarGroupByMenu({ grouping }: { readonly grouping: SidebarGrouping }) {
  const gt = useGT();
  const m = useMessages();
  return (
    <div className="shrink-0 border-b border-border/70 p-1">
      <Menu>
        <MenuTrigger
          render={
            <button
              type="button"
              className="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-left text-base outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-accent sm:min-h-7 sm:text-sm"
            />
          }
        >
          <LayersIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">
            <T>Group by</T>
          </span>{" "}
          <span className="shrink-0 text-muted-foreground">
            {m(SIDEBAR_GROUPING_LABELS[grouping])}
          </span>
          <ChevronRightIcon
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground rtl:-scale-x-100"
          />
        </MenuTrigger>
        <MenuPopup side="inline-end" align="start" aria-label={gt`Group by`}>
          <MenuRadioGroup value={grouping} onValueChange={chooseSidebarGrouping}>
            {sidebarGroupings.map((option) => (
              <MenuRadioItem key={option} value={option} closeOnClick>
                <span className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">
                    {m(SIDEBAR_GROUPING_LABELS[option])}
                  </span>
                  <MenuRadioItemIndicator />
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuPopup>
      </Menu>
    </div>
  );
}

import {
  isSidebarGrouping,
  sidebarGroupings,
} from "@t3tools/client-runtime/state/thread-list-grouping";
import { T, useGT, useMessages } from "gt-react";

import { useClientSettings } from "../../hooks/useSettings";
import { SettingResetButton, SettingsRow } from "../settings/settingsLayout";
import { useSearchableSetting } from "../settings/settingsSearch";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import {
  chooseSidebarGrouping,
  SIDEBAR_GROUPING_LABELS,
  useListedMachineCount,
  useSidebarGrouping,
} from "./sidebarGrouping";

/** The sidebar's Group by choice, in Settings. */
export function SidebarGroupBySettingsRow() {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const chosen = useClientSettings((settings) => settings.sidebarGroupBy) !== "";
  const grouping = useSidebarGrouping(useListedMachineCount(true));
  return (
    <SettingsRow
      {...setting("sidebar-group-by")}
      description={
        <T>
          Sections of the Code list in the sidebar. Until you choose, it groups by machine when
          projects are on more than one.
        </T>
      }
      resetAction={
        chosen ? (
          <SettingResetButton
            ariaLabel={gt`Reset group by to default`}
            onClick={() => chooseSidebarGrouping("")}
          />
        ) : null
      }
      control={
        <Select
          value={grouping}
          onValueChange={(value) => {
            if (isSidebarGrouping(value)) chooseSidebarGrouping(value);
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-full sm:w-auto sm:min-w-44!"
            aria-label={gt`Group by`}
          >
            <SelectValue>{m(SIDEBAR_GROUPING_LABELS[grouping])}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {sidebarGroupings.map((option) => (
              <SelectItem hideIndicator key={option} value={option}>
                {m(SIDEBAR_GROUPING_LABELS[option])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}

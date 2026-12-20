import { useGT } from "gt-react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { WELCOME_ROLE_KEY, WELCOME_ROLES, WelcomeRole } from "../../onboarding/welcomeState";
import { SettingsRow } from "../settings/settingsLayout";
import { useSearchableSetting } from "../settings/settingsSearch";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { useRoleLabels } from "./WelcomeSetupPath";

const NOT_SET = "skipped";

/** The field asked on the Welcome page, changed in place; it only picks what setup recommends. */
export function WelcomeRoleSettingsRow() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const labels = useRoleLabels();
  const [role, setRole] = useLocalStorage(WELCOME_ROLE_KEY, null, WelcomeRole);
  const value = role ?? NOT_SET;
  const notSet = gt({ context: "no field of work chosen" })`Not set`;
  return (
    <SettingsRow
      {...setting("welcome-role")}
      devicePreference
      description={gt`Picks what setup recommends, such as coding agents for engineers or connectors for other fields. It never limits what you can use, and stays on this device.`}
      control={
        <Select
          value={value}
          onValueChange={(next) => {
            const picked = WELCOME_ROLES.find((candidate) => candidate === next);
            setRole(picked ?? "skipped");
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-48" aria-label={gt`Your field`}>
            <SelectValue>{value === NOT_SET ? notSet : labels[value]}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {WELCOME_ROLES.map((candidate) => (
              <SelectItem hideIndicator key={candidate} value={candidate}>
                {labels[candidate]}
              </SelectItem>
            ))}
            <SelectItem hideIndicator value={NOT_SET}>
              {notSet}
            </SelectItem>
          </SelectPopup>
        </Select>
      }
    />
  );
}

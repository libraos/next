import { Link } from "@tanstack/react-router";
import { T } from "gt-react";

import { useAgentdSchedules } from "~/lib/agentdState";

/**
 * Where scheduled and triggered runs happen. Those this computer's server starts wait while it is
 * off; work handed to Cloud Workers goes on, on the LibraOS account. A cloud automation follows
 * Engine's `clock`: started here until the cloud clock reports itself, so each kind is told apart.
 */
export function ScheduledRunsNote() {
  const list = useAgentdSchedules().data;
  const cloud =
    list?.state === "listed" ? list.schedules.filter((schedule) => schedule.where === "cloud") : [];
  const onCloudClock = cloud.some((schedule) => schedule.clock === "cloud");
  const startedHere = cloud.some((schedule) => schedule.clock !== "cloud");
  return (
    <div className="space-y-1 text-xs text-muted-foreground" data-scheduled-runs-note>
      <p>
        <T>
          Scheduled and triggered runs can come while this computer is off or asleep. Those this
          computer starts wait until it is on; work handed to{" "}
          <Link to="/settings/workers" hash="workers-cloud" className="underline">
            Cloud Workers
          </Link>{" "}
          runs on your LibraOS account, so it goes on while the computer is off.
        </T>
      </p>
      {onCloudClock && startedHere ? (
        <p data-scheduled-runs-clock="mixed">
          <T>
            Cloud{" "}
            <Link to="/settings/automations" className="underline">
              automations
            </Link>{" "}
            on the cloud clock run while this computer is off; the others start when it is on, then
            run in the cloud.
          </T>
        </p>
      ) : onCloudClock ? (
        <p data-scheduled-runs-clock="cloud">
          <T>
            Cloud{" "}
            <Link to="/settings/automations" className="underline">
              automations
            </Link>{" "}
            run while this computer is off.
          </T>
        </p>
      ) : startedHere ? (
        <p data-scheduled-runs-clock="local">
          <T>
            Cloud{" "}
            <Link to="/settings/automations" className="underline">
              automations
            </Link>{" "}
            start when this computer is on, then run in the cloud.
          </T>
        </p>
      ) : null}
    </div>
  );
}

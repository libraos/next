import { Link } from "@tanstack/react-router";
import { T } from "gt-react";

/**
 * Where scheduled and triggered runs happen. They start on this computer's server, so a run due
 * while it is off waits; only work handed to Cloud Workers goes on, on the LibraOS account.
 */
export function ScheduledRunsNote() {
  return (
    <p className="text-xs text-muted-foreground" data-scheduled-runs-note>
      <T>
        Scheduled and triggered runs can come while this computer is off or asleep. They start only
        while it is on; work handed to{" "}
        <Link to="/settings/workers" hash="workers-cloud" className="underline">
          Cloud Workers
        </Link>{" "}
        runs on your LibraOS account, so it goes on while the computer is off.
      </T>
    </p>
  );
}

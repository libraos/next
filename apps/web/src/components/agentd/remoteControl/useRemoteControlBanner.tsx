import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { SmartphoneIcon } from "lucide-react";
import { useState } from "react";

import type { ComposerBannerStackItem } from "../../chat/ComposerBannerStack";
import type { RemoteControlAction } from "./remoteControl.logic";
import { RemoteControlPanel } from "./RemoteControlPanel";

/**
 * The thread's `/remote-control` card above the composer: open until dismissed or another thread
 * is shown. Each run mounts the panel anew, so running it again acts again.
 */
export function useRemoteControlBanner(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly threadKey: string;
}) {
  const gt = useGT();
  const [shown, setShown] = useState<{
    readonly threadKey: string;
    readonly action: RemoteControlAction;
    readonly run: number;
  } | null>(null);

  const open = (action: RemoteControlAction) =>
    setShown((current) => ({
      threadKey: input.threadKey,
      action,
      run: (current?.run ?? 0) + 1,
    }));

  const banner: ComposerBannerStackItem | null =
    shown === null || shown.threadKey !== input.threadKey || input.threadId === null
      ? null
      : {
          id: `remote-control:${shown.threadKey}:${String(shown.run)}`,
          variant: "info",
          icon: <SmartphoneIcon />,
          title: gt`Remote control`,
          dismissLabel: gt`Close remote control`,
          onDismiss: () => setShown(null),
          children: (
            <RemoteControlPanel
              key={shown.run}
              environmentId={input.environmentId}
              threadId={input.threadId}
              action={shown.action}
            />
          ),
        };

  return { banner, open };
}

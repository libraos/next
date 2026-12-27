import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT } from "gt-react";
import { CircleAlertIcon, CloudIcon } from "lucide-react";

import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { Button } from "../ui/button";
import { openCloudSwitch, useCanContinueInCloud } from "./cloudSwitch";
import { modelNotOffered } from "./modelNotOffered.logic";

/**
 * The notice for a started chat whose model its agent doesn't run any more, and why it can't send
 * when that is certain (core#2205). `threadRef` is null for a chat to leave alone: a new one, or
 * one whose machine isn't connected, so that its list may be old.
 */
export function useModelNotOffered({
  threadRef,
  onChooseModel,
  ...chat
}: Parameters<typeof modelNotOffered>[0] & {
  readonly threadRef: ScopedThreadRef | null;
  readonly onChooseModel: () => void;
}): { readonly blockReason: string | null; readonly notice: ComposerBannerStackItem } | null {
  const gt = useGT();
  const gone = threadRef === null ? null : modelNotOffered(chat);
  const cloud = useCanContinueInCloud(gone === null ? null : threadRef);
  if (gone === null || threadRef === null) return null;
  const title = gt`${{ model: gone.model }} no longer runs in ${{ agent: gone.agent }} on your plan`;
  return {
    blockReason: gone.certain ? title : null,
    notice: {
      id: "model-not-offered",
      variant: "warning",
      icon: <CircleAlertIcon className="size-4" aria-hidden="true" />,
      title,
      actions: (
        <>
          <Button size="xs" variant={cloud ? "ghost" : "outline"} onClick={onChooseModel}>
            {gt`Choose model`}
          </Button>
          {cloud ? (
            <Button size="xs" variant="outline" onClick={() => openCloudSwitch(threadRef)}>
              <CloudIcon aria-hidden />
              <T>Continue in Cloud</T>
            </Button>
          ) : null}
        </>
      ),
    },
  };
}

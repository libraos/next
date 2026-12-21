import { useGT, useMessages } from "gt-react";
import { CheckIcon, ChevronRightIcon, CopyIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";
import {
  ANCHORED_COPY_TOAST_TIMEOUT_MS,
  showAnchoredCopyErrorToast,
} from "../ui/anchoredCopyToast";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { MiddleTruncate } from "../ui/middle-truncate";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/** The location names this card. Each new reveal key opens it, scrolls to it and focuses it once. */
export interface BackgroundTaskCardLink {
  readonly revealKey: string | null;
  readonly onRevealed: () => void;
}

/** A task's label/value details, under an ancestor `@container/task`. Renders nothing when empty. */
export function TaskDetailList(props: {
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <dl
      className={cn(
        "grid grid-cols-1 gap-x-3 gap-y-0.5 text-xs empty:hidden @xs/task:grid-cols-[max-content_minmax(0,1fr)]",
        props.className,
      )}
    >
      {props.children}
    </dl>
  );
}

export function TaskDetail(props: { readonly label: ReactNode; readonly children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{props.label}</dt>
      <dd className="min-w-0 text-foreground/85 tabular-nums">{props.children}</dd>
    </>
  );
}

/** A branch as one token: cut in the middle to fit, the whole name on hover and copy. */
export function TaskBranch({ branch }: { readonly branch: string }) {
  const gt = useGT();
  const m = useMessages();
  const ref = useRef<HTMLButtonElement>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>({
    onError: (error) => showAnchoredCopyErrorToast(ref, error, m),
    timeout: ANCHORED_COPY_TOAST_TIMEOUT_MS,
  });
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span className="flex min-w-0 font-mono">
        <MiddleTruncate value={branch} />
      </span>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              ref={ref}
              size="icon-micro"
              variant="ghost-muted"
              aria-label={gt`Copy branch name`}
              onClick={() => copyToClipboard(branch, undefined)}
            />
          }
        >
          {isCopied ? (
            <CheckIcon className="size-3 text-success" />
          ) : (
            <CopyIcon className="size-3" />
          )}
        </TooltipTrigger>
        <TooltipPopup>{isCopied ? gt`Copied` : gt`Copy branch name`}</TooltipPopup>
      </Tooltip>
    </span>
  );
}

export function BackgroundTaskCard(props: {
  readonly title: string;
  readonly summary: ReactNode;
  /** Label/value pairs (`TaskDetail`) under the header, across the card's width. */
  readonly details?: ReactNode;
  readonly action?: ReactNode;
  readonly notice?: ReactNode;
  readonly children: ReactNode;
  readonly id?: string;
  readonly link?: BackgroundTaskCardLink | null;
}) {
  const { link = null } = props;
  const revealKey = link?.revealKey ?? null;
  const onRevealed = link?.onRevealed;
  const [open, setOpen] = useState(revealKey !== null);
  const [openedFor, setOpenedFor] = useState(revealKey);
  if (revealKey !== null && revealKey !== openedFor) {
    setOpenedFor(revealKey);
    setOpen(true);
  }
  const cardRef = useRef<HTMLLIElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the linked card's DOM node into view and moves focus to it once per link
  useEffect(() => {
    if (revealKey === null) return;
    cardRef.current?.scrollIntoView({ block: "nearest" });
    triggerRef.current?.focus({ preventScroll: true });
    onRevealed?.();
  }, [revealKey, onRevealed]);
  return (
    <li
      ref={cardRef}
      id={props.id}
      data-linked={link ? "" : undefined}
      className={cn(
        "@container/task min-w-0 rounded-lg border border-border/60 bg-muted/30",
        link && "border-ring ring-1 ring-ring",
      )}
    >
      <Collapsible open={open} onOpenChange={setOpen}>
        {/* The actions move under the title before they leave it less than its basis. The
            trigger reaches back over the chevron's column, so wrapped actions line up with the title. */}
        <div className="flex flex-wrap items-start ps-8">
          <CollapsibleTrigger
            ref={triggerRef}
            className="group -ms-8 flex min-w-0 flex-1 basis-64 items-start gap-2 rounded-lg p-2.5 text-left hover:bg-muted/65 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ChevronRightIcon
              aria-hidden="true"
              className="mt-0.5 size-3.5 shrink-0 text-muted-foreground group-data-panel-open:rotate-90"
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{props.title}</span>
              <span className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
                {props.summary}
              </span>
            </span>
          </CollapsibleTrigger>
          {props.action ? (
            <div className="flex min-w-0 flex-wrap items-center gap-1 pt-1.5 pe-1.5 pb-1.5 empty:hidden">
              {props.action}
            </div>
          ) : null}
        </div>
        {props.details ? (
          <TaskDetailList className="ps-8 pe-2.5 pb-2.5">{props.details}</TaskDetailList>
        ) : null}
        <CollapsiblePanel animate={false}>
          <div className="space-y-2 border-t border-border/60 p-2.5 text-xs">
            <p className="wrap-anywhere whitespace-pre-wrap select-text">{props.title}</p>
            {props.children}
          </div>
        </CollapsiblePanel>
      </Collapsible>
      {props.notice ? <div className="border-t border-border/60 p-2.5">{props.notice}</div> : null}
    </li>
  );
}

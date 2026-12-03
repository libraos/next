import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";

/** The location names this card. Each new reveal key opens it, scrolls to it and focuses it once. */
export interface BackgroundTaskCardLink {
  readonly revealKey: string | null;
  readonly onRevealed: () => void;
}

export function BackgroundTaskCard(props: {
  readonly title: string;
  readonly summary: ReactNode;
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
        "min-w-0 rounded-lg border border-border/60 bg-muted/30",
        link && "border-ring ring-1 ring-ring",
      )}
    >
      <Collapsible open={open} onOpenChange={setOpen}>
        <div className="flex items-start gap-1">
          <CollapsibleTrigger
            ref={triggerRef}
            className="group flex min-w-0 flex-1 items-start gap-2 rounded-lg p-2.5 text-left hover:bg-muted/65 focus-visible:outline-2 focus-visible:outline-ring"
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
          {props.action ? <div className="mt-1.5 mr-1.5 shrink-0">{props.action}</div> : null}
        </div>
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

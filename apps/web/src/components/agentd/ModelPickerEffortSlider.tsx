import type { KeyboardEvent, PointerEvent } from "react";

import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

// The first and last stops sit this far in from the track's ends, under the thumb's middle.
const STOP_INSET_PX = 12;

const stopLeft = (fraction: number) =>
  `calc(${STOP_INSET_PX}px + (100% - ${STOP_INSET_PX * 2}px) * ${fraction})`;

/**
 * Reasoning effort as one track with a stop per level: filled up to the thumb, dotted after it.
 * Arrows, Home and End move by a level; a press or a drag lands on the nearest one.
 */
export function ModelPickerEffortSlider(props: {
  /** The levels, lowest first. */
  levels: ReadonlyArray<{ readonly id: string; readonly description?: string | undefined }>;
  /** The level in use; -1 when none of them is, which shows no thumb. */
  index: number;
  /** The value goes past the last level, as an Ultrathink prompt does: the thumb shows there, and
   * choosing that level still applies it. */
  pastLast?: boolean | undefined;
  /** What the level in use is called, for screen readers. */
  valueText: string;
  label: string;
  /** Why the levels cannot change right now; set, the track reads it on hover. */
  disabledReason?: string | null | undefined;
  onChange: (index: number) => void;
}) {
  const count = props.levels.length;
  const last = Math.max(count - 1, 1);
  const selected = props.pastLast || (props.index >= 0 && props.index < count);
  const position = props.pastLast ? count - 1 : selected ? props.index : -1;
  const disabled = props.disabledReason != null;
  const pick = (index: number) => {
    const next = Math.min(count - 1, Math.max(0, index));
    if (!disabled && index < count && (next !== position || props.pastLast)) props.onChange(next);
  };
  const levelAt = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const span = Math.max(box.width - STOP_INSET_PX * 2, 1);
    const fraction = Math.min(1, Math.max(0, (event.clientX - box.left - STOP_INSET_PX) / span));
    return Math.round(fraction * last);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const step =
      event.key === "ArrowRight" || event.key === "ArrowUp" || event.key === "PageUp"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowDown" || event.key === "PageDown"
          ? -1
          : null;
    const target =
      step !== null
        ? selected
          ? position + step
          : 0
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? count - 1
            : null;
    if (target === null) return;
    // The composer and the picker answer these keys too; on the track they only move the level.
    event.preventDefault();
    event.stopPropagation();
    pick(target);
  };
  const description = props.disabledReason ?? props.levels[position]?.description;
  const track = (
    <div
      role="slider"
      tabIndex={0}
      aria-label={props.label}
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={count - 1}
      aria-valuenow={selected ? position : undefined}
      aria-valuetext={props.valueText}
      aria-disabled={disabled || undefined}
      // Picking a model, or the composer's effort shortcut, moves focus here.
      data-effort-level={props.valueText}
      data-effort-row
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        if (disabled || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.focus({ preventScroll: true });
        pick(levelAt(event));
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) pick(levelAt(event));
      }}
      className={cn(
        "relative h-5 w-50 min-w-28 shrink cursor-pointer touch-none select-none rounded-full bg-foreground/[0.12] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        disabled && "cursor-not-allowed opacity-64",
      )}
    >
      {selected ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 start-0 rounded-full bg-foreground transition-[width] duration-150 ease-out"
          style={{ width: stopLeft(position / last) }}
        />
      ) : null}
      {props.levels.map((level, index) =>
        index === position ? null : (
          <span
            key={level.id}
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute top-1/2 size-1 -translate-x-1/2 -translate-y-1/2 rounded-full",
              index < position ? "bg-background/80" : "bg-foreground/45",
            )}
            style={{ left: stopLeft(index / last) }}
          />
        ),
      )}
      {selected ? (
        <span
          aria-hidden="true"
          data-effort-thumb
          className="pointer-events-none absolute top-1/2 size-6 -translate-x-1/2 -translate-y-1/2 rounded-full border border-foreground/15 bg-background shadow-sm transition-[left] duration-150 ease-out"
          style={{ left: stopLeft(position / last) }}
        />
      ) : null}
    </div>
  );
  // Always the same wrapper, so the focused track stays mounted when a level brings a description.
  return (
    <SharedTooltipTrigger
      render={track}
      label={description}
      disabled={!description}
      className="max-w-64"
    />
  );
}

import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { PlusIcon, ScaleIcon } from "lucide-react";
import { Fragment, type ComponentProps, useState } from "react";

import {
  handleHighlightedPinKeyDown,
  isPinnedSectionBoundary,
  useSetEnvironmentPinned,
} from "../../hooks/useEnvironmentPin";
import { useOrderWhileOpen } from "../../hooks/useOrderWhileOpen";
import { shortcutLabelForCommand } from "../../keybindings";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { ADD_TO_MACHINE_LABEL_CLASS, type EnvironmentOption } from "../BranchToolbar.logic";
import { ComposerContextLabel } from "../ComposerContextLabel";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { ProjectPinButton } from "../ProjectPinButton";
import { ComposerControl } from "../chat/ComposerControl";
import { useComposerMenuProps } from "../chat/composerEventScope";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useLocalModels } from "./localModels";
import type { RunOnEntry } from "./runOnEntries";
import { useModelsOffText } from "./useLocalModelsOff";

export interface RunOnChoicesProps {
  readonly environmentId: EnvironmentId;
  /** The machines that have the project, in the order to show. */
  readonly environments: readonly EnvironmentOption[];
  readonly entries: readonly RunOnEntry[];
  readonly autoEnvironmentLabel?: string | undefined;
  readonly onAutoEnvironment?: (() => void) | undefined;
  readonly onEnvironmentChange?: ((environmentId: EnvironmentId) => void) | undefined;
  /** Opens Add to another machine. */
  readonly onAddToMachine?: (() => void) | undefined;
  readonly disabled?: boolean;
  readonly floatingProps?: ComponentProps<typeof MenuSubPopup>;
}

const AUTO_VALUE = "auto";
const entryValue = (entry: RunOnEntry) => `action:${entry.id}`;
const environmentValue = (id: EnvironmentId) => `env:${id}`;

/** What Run on runs a new thread on now: a chosen entry, Auto, or the draft's machine. */
function runOnChoice(props: {
  readonly environmentId: EnvironmentId;
  readonly environments: readonly EnvironmentOption[];
  readonly entries: readonly RunOnEntry[];
  readonly autoEnvironmentLabel?: string | undefined;
}) {
  const entry = props.entries.find((candidate) => candidate.target?.selected);
  const environment = props.environments.find((env) => env.environmentId === props.environmentId);
  return {
    entry: entry ?? null,
    environment: entry || props.autoEnvironmentLabel ? null : (environment ?? null),
    value: entry
      ? entryValue(entry)
      : props.autoEnvironmentLabel
        ? AUTO_VALUE
        : environmentValue(props.environmentId),
  };
}

function Choice({
  value,
  disabled,
  children,
}: {
  readonly value: string;
  readonly disabled?: boolean;
  readonly children: React.ReactNode;
}) {
  return (
    <MenuRadioItem value={value} disabled={disabled === true} closeOnClick>
      <span className="flex w-full min-w-0 items-center gap-1.5">
        {children}
        <MenuRadioItemIndicator className="ms-auto" />
      </span>
    </MenuRadioItem>
  );
}

function EntryIcon({ entry }: { readonly entry: RunOnEntry }) {
  return entry.machine ? (
    <EnvironmentMachineIcon kind={entry.machine} className="size-3 shrink-0" />
  ) : (
    <entry.icon aria-hidden="true" className="size-3 shrink-0" />
  );
}

/** A label with the reason it can't be chosen, or a detail, under it, and a `line` shown whole. */
function Label({
  text,
  note,
  line,
}: {
  readonly text: string;
  readonly note?: string | undefined;
  readonly line?: string | undefined;
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate">{text}</span>
      {note === undefined ? null : (
        <span className="truncate text-muted-foreground text-xs">{note}</span>
      )}
      {line === undefined ? null : (
        <span className="max-w-64 whitespace-normal text-muted-foreground text-xs">{line}</span>
      )}
    </span>
  );
}

/**
 * A new thread's Run on, as Claude shapes it: Cloud, Local (this computer), then Other machines
 * with the rest and the ways to add one. A machine stands only once: Cloud's own workspace is
 * Cloud, and this computer is Local.
 */
export function RunOnChoices({
  environmentId,
  environments,
  entries,
  autoEnvironmentLabel,
  onAutoEnvironment,
  onEnvironmentChange,
  onAddToMachine,
  disabled = false,
  floatingProps,
}: RunOnChoicesProps) {
  const gt = useGT();
  const setEnvironmentPinned = useSetEnvironmentPinned();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const pinShortcutLabel = shortcutLabelForCommand(keybindings, "thread.pin");
  const choice = runOnChoice({ environmentId, environments, entries, autoEnvironmentLabel });
  const cloud = entries.find((entry) => entry.target?.first);
  const local = environments.find((env) => env.isPrimary);
  const localEntry = local ? undefined : entries.find((entry) => entry.local);
  const others = environments.filter(
    (env) => !env.isPrimary && env.environmentId !== cloud?.environment?.id,
  );
  const otherTargets = entries.filter(
    (entry) => entry.target && !entry.target.first && !entry.local,
  );
  const links = entries.filter((entry) => !entry.target);
  // The app's own server is this computer only in the desktop app; a browser names the host.
  const { offOn } = useLocalModels(true);
  const modelsOff = useModelsOffText();
  const localLine = offOn === null ? undefined : modelsOff;
  const localText = (label: string) =>
    window.desktopBridge ? { text: gt`Local`, note: label } : { text: label };
  const chosenInside =
    choice.entry !== null && otherTargets.includes(choice.entry)
      ? choice.entry.label
      : choice.environment !== null && others.includes(choice.environment)
        ? choice.environment.label
        : undefined;
  const select = (value: string) => {
    if (value === AUTO_VALUE) return onAutoEnvironment?.();
    if (value.startsWith("env:")) return onEnvironmentChange?.(value.slice(4) as EnvironmentId);
    const entry = entries.find((candidate) => entryValue(candidate) === value);
    if (entry?.environment?.selects) onEnvironmentChange?.(entry.environment.id);
    else entry?.open();
  };
  const entryChoice = (entry: RunOnEntry, text?: string) => (
    <Choice
      key={entry.id}
      value={entryValue(entry)}
      disabled={disabled || entry.target?.blocked !== undefined}
    >
      <EntryIcon entry={entry} />
      <Label
        text={text ?? entry.label}
        note={entry.target?.blocked}
        line={entry.local ? localLine : undefined}
      />
    </Choice>
  );
  const environmentDisabled = (env: EnvironmentOption) =>
    disabled || (!onEnvironmentChange && env.environmentId !== environmentId);

  return (
    <MenuGroup>
      <MenuGroupLabel>
        <T>Run on</T>
      </MenuGroupLabel>
      <MenuRadioGroup value={choice.value} onValueChange={select}>
        {cloud ? entryChoice(cloud) : null}
        {local ? (
          <Choice
            value={environmentValue(local.environmentId)}
            disabled={environmentDisabled(local)}
          >
            <EnvironmentMachineIcon kind={local.machine} className="size-3 shrink-0" />
            <Label {...localText(local.label)} line={localLine} />
          </Choice>
        ) : localEntry ? (
          entryChoice(localEntry, localText(localEntry.label).text)
        ) : null}
        {onAutoEnvironment ? (
          <Choice value={AUTO_VALUE} disabled={disabled}>
            <ScaleIcon className="size-3 shrink-0" aria-hidden="true" />
            <Label text={autoEnvironmentLabel ?? gt`Auto balance`} />
          </Choice>
        ) : null}
      </MenuRadioGroup>
      {others.length + otherTargets.length + links.length > 0 || onAddToMachine ? (
        <MenuSub>
          <MenuSubTrigger>
            <span className="min-w-0 truncate">
              <T>Other machines</T>
            </span>
            {chosenInside === undefined ? null : <MenuItemDetail>{chosenInside}</MenuItemDetail>}
          </MenuSubTrigger>
          <MenuSubPopup
            {...floatingProps}
            onKeyDown={(event) =>
              handleHighlightedPinKeyDown(
                event,
                keybindings,
                others,
                (env) => env.environmentId,
                (env) => setEnvironmentPinned(env.environmentId, !env.pinned),
              )
            }
          >
            <MenuRadioGroup value={choice.value} onValueChange={select}>
              {others.map((env, index) => (
                <Fragment key={env.environmentId}>
                  {isPinnedSectionBoundary(others, index, (other) => other.pinned === true) ? (
                    <MenuSeparator />
                  ) : null}
                  <MenuRadioItem
                    value={environmentValue(env.environmentId)}
                    data-pin-item-id={env.environmentId}
                    disabled={environmentDisabled(env)}
                    closeOnClick
                  >
                    <span className="flex w-full min-w-0 items-center gap-1.5">
                      <EnvironmentMachineIcon kind={env.machine} className="size-3 shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{env.label}</span>
                      <MenuRadioItemIndicator />
                      <ProjectPinButton
                        name={env.label}
                        pinned={env.pinned === true}
                        shortcutLabel={pinShortcutLabel}
                        onToggle={() => setEnvironmentPinned(env.environmentId, !env.pinned)}
                      />
                    </span>
                  </MenuRadioItem>
                </Fragment>
              ))}
              {otherTargets.map((entry) => entryChoice(entry))}
            </MenuRadioGroup>
            {onAddToMachine ? (
              <MenuItem onClick={onAddToMachine} disabled={disabled}>
                <span className={ADD_TO_MACHINE_LABEL_CLASS}>
                  <PlusIcon aria-hidden="true" className="size-3" />
                  <T>Add to another machine</T>
                </span>
              </MenuItem>
            ) : null}
            {links.length > 0 && others.length + otherTargets.length > 0 ? <MenuSeparator /> : null}
            {links.map((entry) => (
              <MenuItem key={entry.id} onClick={entry.open}>
                <span className="flex min-w-0 items-center gap-1.5">
                  <EntryIcon entry={entry} />
                  <span className="min-w-0 truncate">{entry.label}</span>
                </span>
              </MenuItem>
            ))}
          </MenuSubPopup>
        </MenuSub>
      ) : null}
    </MenuGroup>
  );
}

/** The composer strip's own Run on, for a new thread with somewhere else to run. */
export function RunOnMenu(props: Omit<RunOnChoicesProps, "floatingProps">) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const floatingProps = useComposerMenuProps();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const shortcutLabel = shortcutLabelForCommand(keybindings, "composer.host");
  const environments = useOrderWhileOpen(props.environments, (env) => env.environmentId, open);
  const choice = runOnChoice({ ...props, environments });
  const label =
    choice.entry?.label ?? props.autoEnvironmentLabel ?? choice.environment?.label ?? gt`Run on`;
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <SharedTooltipTrigger
        render={
          <MenuTrigger
            render={
              <ComposerControl
                size="xs"
                className="min-w-0 max-w-full"
                aria-label={gt`Run on`}
                data-composer-shortcut="composer.host"
                data-composer-context-control
              />
            }
          />
        }
        label={
          <>
            {label}
            {shortcutLabel ? ` · ${shortcutLabel}` : null}
          </>
        }
      >
        {choice.entry ? (
          <EntryIcon entry={choice.entry} />
        ) : props.autoEnvironmentLabel ? (
          <ScaleIcon className="size-3 shrink-0" aria-hidden="true" />
        ) : (
          <EnvironmentMachineIcon
            kind={choice.environment?.machine ?? "server"}
            className="size-3 shrink-0"
          />
        )}
        <ComposerContextLabel>{label}</ComposerContextLabel>
      </SharedTooltipTrigger>
      <MenuPopup side="top" align="start" {...floatingProps}>
        <RunOnChoices {...props} environments={environments} floatingProps={floatingProps} />
      </MenuPopup>
    </Menu>
  );
}

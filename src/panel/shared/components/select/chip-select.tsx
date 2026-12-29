import { Button } from "@base-ui/react/button";
import { Combobox } from "@base-ui/react/combobox";
import { Select } from "@base-ui/react/select";
import { useRef, type ReactNode } from "react";

import { Icon, type IconName } from "../icons/icons.tsx";
import { TooltipWrapper } from "../tooltip.tsx";
import { ChipCaret } from "./chip-caret.tsx";
import { LookupField } from "./lookup-field.tsx";
import {
  SELECT_ACTION_VALUE,
  SelectOptions,
  type SelectAction,
  type SelectOption,
} from "./select-field.tsx";
import { useMenuOptions } from "./use-menu-options.ts";

type ChipOption = SelectOption & {
  /** Shorter text for the chip itself; the menu shows `label`. */
  chipLabel?: string;
  /** Optional formatting for the selected value and its tooltip. */
  chipContent?: ReactNode;
  tooltipContent?: ReactNode;
};

type ChipSelectProps = {
  id: string;
  /** What the chip chooses, such as "Model"; announced with the value. */
  label: string;
  options: ChipOption[];
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean;
  loading?: boolean;
  /** Shown while no option is selected. */
  placeholder?: string;
  /** Explains a disabled chip, or adds detail to an enabled one. */
  tooltip?: string;
  /** A command listed after the options, such as "Add project…". It runs once the menu closes. */
  action?: SelectAction;
  /** A line under the menu's options. */
  footer?: string;
  /**
   * Shows only the selected option's icon. The label stays in the accessible
   * name and tooltip.
   */
  iconOnly?: boolean;
  /** Adds a search input to the menu, as in `LookupField`. */
  searchable?: boolean;
  /** A related control pinned under a searchable menu's options. */
  control?: ReactNode;
  /** Plural noun for a search's empty message, such as "models". */
  itemsLabel?: string;
  stableWhileOpen?: boolean;
};

/**
 * A compact, pill-shaped select for options beside an input, such as the
 * new-task composer's model and permission choices. Its menu matches
 * `SelectField`'s.
 */
export function ChipSelect({
  id,
  label,
  options,
  value,
  onValueChange,
  disabled = false,
  loading = false,
  placeholder = label,
  tooltip,
  action,
  footer,
  control,
  iconOnly = false,
  searchable = false,
  itemsLabel,
  stableWhileOpen = false,
}: ChipSelectProps) {
  const menu = useMenuOptions(options, stableWhileOpen);
  const selected = menu.options.find((option) => option.value === value);

  // The action waits for the menu to close and return focus to the chip, so
  // a dialog it opens restores focus there.
  const actionChosen = useRef(false);

  const choose = (next: string | null) => {
    if (next === SELECT_ACTION_VALUE) actionChosen.current = true;
    else onValueChange(next ?? "");
  };

  const closed = (open: boolean) => {
    if (open || !actionChosen.current) return;
    actionChosen.current = false;
    action?.onSelect();
  };

  const trigger = (
    <ChipSelectTrigger
      {...{ id, label, selected, placeholder, loading, tooltip }}
      {...{ iconOnly, searchable }}
    />
  );

  if (searchable) {
    return (
      <LookupField
        {...{ id, label, options, value, onValueChange, action, footer }}
        {...{
          control,
          disabled,
          loading,
          itemsLabel,
          trigger,
          stableWhileOpen,
        }}
      />
    );
  }

  return (
    <Select.Root
      onOpenChange={menu.onOpenChange}
      items={menu.options}
      value={selected ? value : null}
      disabled={disabled || loading}
      onValueChange={choose}
      onOpenChangeComplete={closed}
    >
      {trigger}
      <SelectOptions options={menu.options} action={action} footer={footer} />
    </Select.Root>
  );
}

type ChipSelectTriggerProps = Pick<
  ChipSelectProps,
  "id" | "label" | "tooltip"
> & {
  selected?: ChipOption;
  placeholder: string;
  loading: boolean;
  iconOnly: boolean;
  searchable: boolean;
};

/** The chip, named with its value, and its tooltip. */
function ChipSelectTrigger({
  id,
  label,
  selected,
  placeholder,
  loading,
  tooltip,
  iconOnly,
  searchable,
}: ChipSelectTriggerProps) {
  const text = selected ? (selected.chipLabel ?? selected.label) : placeholder;
  const name = `${label}: ${loading ? "loading" : text}`;

  const Trigger = searchable ? Combobox.Trigger : Select.Trigger;

  return (
    <TooltipWrapper
      label={tooltip ?? name}
      triggerLabel={name}
      content={loading || tooltip ? undefined : selected?.tooltipContent}
    >
      <Trigger
        id={id}
        className="option-chip chip-select"
        // Select takes a disabled trigger out of the tab order, so put it back.
        render={<Button focusableWhenDisabled tabIndex={0} />}
        aria-busy={loading || undefined}
        aria-description={tooltip}
        data-placeholder={selected ? undefined : ""}
        data-icon-only={iconOnly || undefined}
      >
        <ChipSelectValue
          icon={selected?.icon}
          text={loading ? label : (selected?.chipContent ?? text)}
          loading={loading}
          iconOnly={iconOnly}
        />
      </Trigger>
    </TooltipWrapper>
  );
}

type ChipSelectValueProps = {
  icon?: IconName;
  text: ReactNode;
  loading: boolean;
  iconOnly: boolean;
};

/**
 * The chip's icon, text and caret. An icon-only chip keeps the spinner while
 * loading.
 */
function ChipSelectValue({
  icon,
  text,
  loading,
  iconOnly,
}: ChipSelectValueProps) {
  return (
    <>
      {icon && <Icon name={icon} size={10} className="chip-select-icon" />}
      {!iconOnly && <span className="text-ellipsis">{text}</span>}
      {(!iconOnly || loading) && <ChipCaret loading={loading} />}
    </>
  );
}

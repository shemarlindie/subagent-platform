import type { RenderChildren } from "claude-code";

import { Select } from "./elements.ts";
import { Labeled } from "./labeled.tsx";

type ChoiceProps = {
  /** Desktop uses the key as the menu's accessible name. */
  name?: string;
  label: string;
  /** Shown beside the label. */
  info?: RenderChildren;
  help?: RenderChildren;
  value: string;
  /** Disabled options stay out of the menu unless one is chosen. */
  options: readonly { value: string; label: string; disabled?: boolean }[];
  onSelect: (value: string) => unknown;
};

export function Choice({
  name,
  label,
  info,
  help,
  value,
  options,
  onSelect,
}: ChoiceProps) {
  return (
    <Labeled label={label} info={info} help={help}>
      <Select
        key={name ?? label}
        value={value}
        options={options.filter(
          (option) => !option.disabled || option.value === value,
        )}
        onSelect={onSelect}
      />
    </Labeled>
  );
}

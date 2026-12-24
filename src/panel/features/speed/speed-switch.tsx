import { ToggleGroup } from "@base-ui/react/toggle-group";

import type { SpeedChoice } from "../../../core/shared/providers/types.ts";
import { SegmentedOption } from "../../shared/components/segmented-option.tsx";
import { SpeedIcon } from "./speed-icon.tsx";
import { speedNote } from "./speed-note.ts";

export type SpeedSwitchProps = {
  /** Standard, then each faster speed. */
  choices: (SpeedChoice & { note?: string; disabled?: boolean })[];
  value: string;
  paused?: boolean;
  onValueChange: (speed: string) => void;
};

/** One bolt to pick each speed a model offers. */
export const SpeedSwitch = ({
  choices,
  value,
  paused,
  onValueChange,
}: SpeedSwitchProps) => (
  <ToggleGroup
    className="view-switch speed-switch"
    aria-label="Speed"
    value={[value]}
    onValueChange={([next]) => next && onValueChange(next)}
  >
    {choices.map((choice) => (
      <SegmentedOption
        key={choice.id}
        value={choice.id}
        aria-label={choice.name}
        tooltip={choice.note ?? speedNote(choice)}
        disabled={choice.disabled}
        data-paused={(paused && choice.id === value) || undefined}
      >
        <SpeedIcon speed={choice.id} size={13} />
      </SegmentedOption>
    ))}
  </ToggleGroup>
);

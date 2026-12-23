import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";

import type { SpeedChoice } from "../../../core/shared/providers/types.ts";
import { withFinalPeriod } from "../../../core/shared/text.ts";
import { TooltipWrapper } from "../../shared/components/tooltip.tsx";
import { SpeedIcon } from "./speed-icon.tsx";

export type SpeedSwitchProps = {
  /** Standard, then each faster speed. */
  choices: SpeedChoice[];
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
    {choices.map(({ id, name, description }) => (
      <TooltipWrapper
        key={id}
        label={`${name}. ${withFinalPeriod(description)}`}
        triggerLabel={name}
        content={
          <>
            <span className="speed-tooltip-name">{name}</span>
            <span className="speed-tooltip-note">
              {withFinalPeriod(description)}
            </span>
          </>
        }
      >
        <Toggle
          value={id}
          className="view-option"
          data-paused={(paused && id === value) || undefined}
        >
          <SpeedIcon speed={id} size={13} />
        </Toggle>
      </TooltipWrapper>
    ))}
  </ToggleGroup>
);

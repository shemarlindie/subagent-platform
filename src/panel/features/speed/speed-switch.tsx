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
  /** What a choice's tooltip says under its name, its description by default. */
  describe?: (choice: SpeedChoice) => string;
  onValueChange: (speed: string) => void;
};

/** One bolt to pick each speed a model offers. */
export const SpeedSwitch = ({
  choices,
  value,
  paused,
  describe = ({ description }) => withFinalPeriod(description),
  onValueChange,
}: SpeedSwitchProps) => (
  <ToggleGroup
    className="view-switch speed-switch"
    aria-label="Speed"
    value={[value]}
    onValueChange={([next]) => next && onValueChange(next)}
  >
    {choices.map((choice) => (
      <TooltipWrapper
        key={choice.id}
        label={`${choice.name}. ${describe(choice)}`}
        triggerLabel={choice.name}
        content={
          <>
            <span className="speed-tooltip-name">{choice.name}</span>
            <span className="speed-tooltip-note">{describe(choice)}</span>
          </>
        }
      >
        <Toggle
          value={choice.id}
          className="view-option"
          data-paused={(paused && choice.id === value) || undefined}
        >
          <SpeedIcon speed={choice.id} size={13} />
        </Toggle>
      </TooltipWrapper>
    ))}
  </ToggleGroup>
);

import { Button } from "@base-ui/react/button";
import { Toggle } from "@base-ui/react/toggle";
import type { ComponentProps } from "react";

import { TooltipWrapper } from "./tooltip.tsx";

type SegmentedOptionProps = Omit<
  ComponentProps<typeof Toggle>,
  "className" | "render"
> & {
  /** Describes the option, or why it's disabled. */
  tooltip?: string;
};

/** One option of a segmented control. Its tooltip still opens while disabled. */
export function SegmentedOption({ tooltip, ...props }: SegmentedOptionProps) {
  const option = (
    <Toggle
      {...props}
      className="view-option"
      render={<Button focusableWhenDisabled />}
    />
  );

  if (!tooltip) return option;

  return (
    <TooltipWrapper label={tooltip} triggerLabel={props["aria-label"] ?? null}>
      {option}
    </TooltipWrapper>
  );
}
